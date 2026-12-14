// SPDX-License-Identifier: GPL-3.0-only

use super::{journal::generation_theme, CURSOR_SLOTS};
use std::collections::HashSet;
#[cfg(any(target_os = "windows", unix))]
use std::fs::File;
use std::io;

#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) struct Segment(Vec<u16>);

impl Segment {
    pub fn new(units: Vec<u16>) -> Result<Self, String> {
        if units.is_empty()
            || units.len() > 255
            || units.last().is_some_and(|&u| matches!(u, 32 | 46))
            || units.iter().any(
                |&u| matches!(u, 0..=31 | 127..=159 | 34 | 42 | 47 | 58 | 60 | 62 | 63 | 92 | 124),
            )
        {
            Err("Unsafe cursor path segment".into())
        } else {
            Ok(Self(units))
        }
    }

    pub fn literal(name: &str) -> Self {
        Self::new(name.encode_utf16().collect()).expect("known safe segment")
    }

    pub fn units(&self) -> &[u16] {
        &self.0
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(super) struct Identity {
    pub volume: u64,
    pub file_id: [u8; 16],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Info {
    pub identity: Identity,
    pub directory: bool,
    pub reparse: bool,
    pub single_link: bool,
}

pub(super) struct Entry {
    pub name: Vec<u16>,
    pub file_id: [u8; 16],
}

#[derive(Clone, Copy)]
pub(super) enum Access {
    Inspect,
    Read,
    Delete,
    CreateDir,
    WriteNew,
    JournalTemp,
    #[cfg(target_os = "windows")]
    JournalArchive,
    #[cfg(target_os = "windows")]
    JournalParent {
        create: bool,
    },
    #[cfg(target_os = "windows")]
    CheckWritable {
        new_dir: bool,
    },
    #[cfg(target_os = "windows")]
    VerifyEntry,
    #[cfg(target_os = "windows")]
    ExistingLock,
    #[cfg(any(target_os = "windows", unix))]
    Lock,
}

pub(super) trait JournalFs: RelativeFs {
    fn write_journal(&self, file: &mut Self::Handle, bytes: &[u8]) -> Result<(), String>;
    fn flush_journal_data(&self, file: &Self::Handle) -> Result<(), String>;
    fn rename_no_replace(
        &self,
        source: &Self::Handle,
        parent: &Self::Handle,
        target: &Segment,
    ) -> io::Result<()>;
    fn flush_published_journal(&self, file: &Self::Handle) -> Result<(), String>;
}

pub(super) trait RelativeFs {
    type Handle;

    fn info(&self, handle: &Self::Handle) -> Result<Info, String>;
    fn open(
        &self,
        parent: &Self::Handle,
        name: &Segment,
        directory: bool,
        access: Access,
    ) -> Result<Option<Self::Handle>, String>;
    fn entries(&self, directory: &Self::Handle) -> Result<Vec<Entry>, String>;
    fn write(&self, file: &mut Self::Handle, bytes: &[u8]) -> Result<(), String>;
    fn delete(&self, object: &Self::Handle) -> Result<(), String>;
}

pub(super) struct Pinned<H> {
    pub handle: H,
    info: Info,
}

impl<H> Pinned<H> {
    pub fn identity(&self) -> Identity {
        self.info.identity
    }

    pub fn verify(&self, fs: &impl RelativeFs<Handle = H>) -> Result<(), String> {
        if fs.info(&self.handle)? != self.info {
            return Err("Cursor path identity or attributes changed".into());
        }
        Ok(())
    }
}

fn pin<F: RelativeFs>(
    fs: &F,
    handle: F::Handle,
    directory: bool,
) -> Result<Pinned<F::Handle>, String> {
    let info = fs.info(&handle)?;
    if info.reparse || info.directory != directory || (!directory && !info.single_link) {
        return Err("Cursor cache refused a reparse point, hard link or wrong object type".into());
    }
    if info.identity.file_id == [0; 16] {
        return Err("Cursor cache could not verify a file ID".into());
    }
    Ok(Pinned { handle, info })
}

pub(super) fn verify_chain<F: RelativeFs>(
    fs: &F,
    chain: &[Pinned<F::Handle>],
) -> Result<(), String> {
    let root = chain.first().ok_or("Missing trusted cursor directory")?;
    for dir in chain {
        dir.verify(fs)?;
        if !dir.info.directory || dir.info.identity.volume != root.info.identity.volume {
            return Err("Cursor directory chain left its volume".into());
        }
    }
    Ok(())
}

pub(super) fn open_child<F: RelativeFs>(
    fs: &F,
    parent: &Pinned<F::Handle>,
    name: &Segment,
    directory: bool,
    access: Access,
    expected_id: Option<[u8; 16]>,
) -> Result<Option<Pinned<F::Handle>>, String> {
    parent.verify(fs)?;
    let child = fs.open(&parent.handle, name, directory, access)?;
    parent.verify(fs)?;
    let Some(child) = child else {
        return if expected_id.is_some() {
            Err("Cursor cache entry disappeared".into())
        } else {
            Ok(None)
        };
    };
    let child = pin(fs, child, directory)?;
    if child.info.identity.volume != parent.info.identity.volume
        || expected_id.is_some_and(|id| id != child.info.identity.file_id)
    {
        return Err("Cursor cache entry changed volume or file ID".into());
    }
    Ok(Some(child))
}

pub(super) fn walk<F: RelativeFs>(
    fs: &F,
    root: F::Handle,
    components: &[Segment],
) -> Result<Vec<Pinned<F::Handle>>, String> {
    let mut chain = vec![pin(fs, root, true)?];
    for name in components {
        verify_chain(fs, &chain)?;
        let dir = open_child(fs, chain.last().unwrap(), name, true, Access::Inspect, None)?
            .ok_or("Missing directory in the cursor profile path")?;
        chain.push(dir);
    }
    verify_chain(fs, &chain)?;
    Ok(chain)
}

#[cfg(any(target_os = "windows", unix))]
pub(super) const PROFILE_LOCK: &str = "VibePaw.windows-cursor.lock";

#[cfg(any(target_os = "windows", unix))]
pub(super) fn open_lock(
    fs: &impl RelativeFs<Handle = File>,
    chain: &[Pinned<File>],
) -> Result<File, String> {
    lock_file(fs, chain, Access::Lock)?.ok_or("Could not open Windows cursor profile lock".into())
}

#[cfg(target_os = "windows")]
pub(super) fn open_existing_lock(
    fs: &impl RelativeFs<Handle = File>,
    chain: &[Pinned<File>],
) -> Result<Option<File>, String> {
    lock_file(fs, chain, Access::ExistingLock)
}

#[cfg(any(target_os = "windows", unix))]
fn lock_file(
    fs: &impl RelativeFs<Handle = File>,
    chain: &[Pinned<File>],
    access: Access,
) -> Result<Option<File>, String> {
    let parent = chain
        .last()
        .ok_or("Missing Windows cursor profile parent")?;
    let Some(lock) = open_child(
        fs,
        parent,
        &Segment::literal(PROFILE_LOCK),
        false,
        access,
        None,
    )?
    else {
        return Ok(None);
    };
    #[cfg(target_os = "windows")]
    if matches!(access, Access::ExistingLock) {
        fs2::FileExt::try_lock_exclusive(&lock.handle)
            .map_err(|_| "Windows cursor profile is busy".to_string())?;
        lock.verify(fs)?;
        verify_chain(fs, chain)?;
        return Ok(Some(lock.handle));
    }
    fs2::FileExt::lock_exclusive(&lock.handle)
        .map_err(|e| format!("Could not lock Windows cursor state: {e}"))?;
    lock.verify(fs)?;
    verify_chain(fs, chain)?;
    Ok(Some(lock.handle))
}

const JOURNAL_TEMP_PREFIX: &str = "cursor-journal-";
const JOURNAL_TEMP_SUFFIX: &str = ".tmp";
const JOURNAL_ROLLOVER_SUFFIX: &str = ".previous";

pub(super) fn journal_temporary_name() -> Segment {
    Segment::literal(&format!(
        "{JOURNAL_TEMP_PREFIX}{}{JOURNAL_TEMP_SUFFIX}",
        uuid::Uuid::new_v4().simple()
    ))
}

pub(super) fn journal_rollover_name(replacement: Identity) -> Segment {
    let id = u128::from_be_bytes(replacement.file_id);
    Segment::literal(&format!(
        "{JOURNAL_TEMP_PREFIX}{id:032x}{JOURNAL_ROLLOVER_SUFFIX}"
    ))
}

fn reserved_journal_name(name: &str, suffix: &str) -> bool {
    name.strip_prefix(JOURNAL_TEMP_PREFIX)
        .and_then(|name| name.strip_suffix(suffix))
        .is_some_and(|id| {
            id.len() == 32
                && id
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        })
}

pub(super) fn journal_rollover<F: RelativeFs>(
    fs: &F,
    parent: &Pinned<F::Handle>,
) -> Result<Option<(Segment, [u8; 16])>, String> {
    parent.verify(fs)?;
    let mut found = None;
    for entry in fs.entries(&parent.handle)? {
        if String::from_utf16(&entry.name)
            .is_ok_and(|name| reserved_journal_name(&name, JOURNAL_ROLLOVER_SUFFIX))
        {
            if found.is_some() {
                return Err("Multiple interrupted cursor journal publications".into());
            }
            found = Some((Segment::new(entry.name)?, entry.file_id));
        }
    }
    parent.verify(fs)?;
    Ok(found)
}

pub(super) fn discard_unpublished_journals<F: RelativeFs>(
    fs: &F,
    parent: &Pinned<F::Handle>,
) -> Result<(), String> {
    parent.verify(fs)?;
    // Under the profile lock, only the reserved staging names can be left by
    // an interrupted writer. The published name is never a cleanup candidate.
    for entry in fs.entries(&parent.handle)? {
        let Ok(name) = String::from_utf16(&entry.name) else {
            continue;
        };
        if !reserved_journal_name(&name, JOURNAL_TEMP_SUFFIX) {
            continue;
        }
        let name = Segment::new(entry.name)?;
        let Ok(Some(file)) = open_child(
            fs,
            parent,
            &name,
            false,
            Access::Delete,
            Some(entry.file_id),
        ) else {
            continue; // Leave aliases, wrong types and entries we cannot pin alone.
        };
        file.verify(fs)?;
        parent.verify(fs)?;
        fs.delete(&file.handle)?;
    }
    Ok(())
}

pub(super) fn publish_journal<F: JournalFs>(
    fs: &F,
    parent: &Pinned<F::Handle>,
    temporary: &Segment,
    target: &Segment,
    bytes: &[u8],
    previous: Option<&Pinned<F::Handle>>,
    published_on_disk: &mut bool,
) -> Result<Pinned<F::Handle>, String> {
    if !parent.info.directory || temporary == target {
        return Err("Invalid cursor journal parent or staging name".into());
    }
    parent.verify(fs)?;
    let mut file = fs
        .open(&parent.handle, temporary, false, Access::JournalTemp)?
        .ok_or("Could not create an exclusive cursor journal temporary file")?;
    let before_rename = (|| {
        fs.write_journal(&mut file, bytes)?;
        fs.flush_journal_data(&file)?;
        let info = fs.info(&file)?;
        if info.identity.volume != parent.info.identity.volume
            || info.identity.file_id == [0; 16]
            || info.directory
            || info.reparse
            || !info.single_link
        {
            return Err("Invalid cursor journal temporary file identity or attributes".into());
        }
        parent.verify(fs)?;
        // If the process exits after this move, the exact prior journal is
        // recoverable under a name that binds it to this new file's identity.
        let rollover = journal_rollover_name(info.identity);
        if let Some(previous) = previous {
            archive_journal(fs, parent, previous, target, &rollover)?;
        }
        if let Err(error) = rename_journal(fs, &file, parent, target) {
            if let Some(previous) = previous {
                // A concurrent occupant is never displaced, even to roll back.
                let _ = archive_journal(fs, parent, previous, &rollover, target);
            }
            return Err(error);
        }
        *published_on_disk = true;
        Ok(info)
    })();
    let info = match before_rename {
        Ok(info) => info,
        Err(error) => {
            // Even if the parent changed, only the unpublished open handle is safe to delete.
            fs.delete(&file).map_err(|cleanup| {
                format!("{error}; cursor journal temporary cleanup failed: {cleanup}")
            })?;
            return Err(error);
        }
    };
    fs.flush_published_journal(&file)?;
    if fs.info(&file)? != info {
        return Err("Published cursor journal identity or attributes changed".into());
    }
    parent.verify(fs)?;
    if let Some(previous) = previous {
        previous.verify(fs)?;
        fs.delete(&previous.handle)?;
    }
    Ok(Pinned { handle: file, info })
}

fn rename_journal<F: JournalFs>(
    fs: &F,
    source: &F::Handle,
    parent: &Pinned<F::Handle>,
    target: &Segment,
) -> Result<(), String> {
    fs.rename_no_replace(source, &parent.handle, target)
        .map_err(|error| {
            if error.kind() == io::ErrorKind::AlreadyExists {
                "Cursor journal publication conflict: destination already exists".into()
            } else {
                format!("Could not rename cursor journal by handle: {error}")
            }
        })
}

pub(super) fn archive_journal<F: JournalFs>(
    fs: &F,
    parent: &Pinned<F::Handle>,
    source: &Pinned<F::Handle>,
    original: &Segment,
    archive: &Segment,
) -> Result<(), String> {
    if original == archive
        || parent.info.identity.volume != source.info.identity.volume
        || !parent.info.directory
        || source.info.directory
    {
        return Err("Invalid cursor journal archive target".into());
    }
    let verify = || {
        parent.verify(fs)?;
        source.verify(fs)
    };
    verify()?;
    rename_journal(fs, &source.handle, parent, archive)?;
    if let Err(error) = fs
        .flush_published_journal(&source.handle)
        .and_then(|()| verify())
    {
        // Neither a failed barrier nor a concurrently recreated original name
        // authorizes discarding either file.
        let _ = verify()
            .and_then(|()| rename_journal(fs, &source.handle, parent, original))
            .and_then(|()| fs.flush_published_journal(&source.handle));
        return Err(error);
    }
    Ok(())
}

fn slot_names() -> impl Iterator<Item = Segment> {
    CURSOR_SLOTS
        .iter()
        .map(|slot| Segment::literal(slot.ani_filename))
}

pub(super) fn generation_segment(name: &str) -> Result<Segment, String> {
    generation_theme(name).ok_or("Invalid Windows cursor generation")?;
    Segment::new(name.encode_utf16().collect())
}

pub(super) fn pin_slots<F: RelativeFs>(
    fs: &F,
    chain: &[Pinned<F::Handle>],
    generation: &Pinned<F::Handle>,
    expected: Option<&[[u8; 16]]>,
) -> Result<Vec<Pinned<F::Handle>>, String> {
    verify_chain(fs, chain)?;
    let mut pins = Vec::with_capacity(CURSOR_SLOTS.len());
    for (i, name) in slot_names().enumerate() {
        pins.push(
            open_child(
                fs,
                generation,
                &name,
                false,
                Access::Read,
                expected.map(|ids| ids[i]),
            )?
            .ok_or("Missing cursor animation file")?,
        );
    }
    Ok(pins)
}

pub(super) struct Draft<H> {
    dir: Pinned<H>,
    file_ids: Vec<[u8; 16]>,
}

impl<H> Draft<H> {
    pub fn create(
        fs: &impl RelativeFs<Handle = H>,
        chain: &[Pinned<H>],
        generation: &str,
    ) -> Result<Self, String> {
        let generation = generation_segment(generation)?;
        verify_chain(fs, chain)?;
        let dir = open_child(
            fs,
            chain.last().unwrap(),
            &generation,
            true,
            Access::CreateDir,
            None,
        )?
        .ok_or("Could not create cursor generation")?;
        Ok(Self {
            dir,
            file_ids: Vec::with_capacity(CURSOR_SLOTS.len()),
        })
    }

    pub fn write_and_pin(
        &mut self,
        fs: &impl RelativeFs<Handle = H>,
        chain: &[Pinned<H>],
        bytes: Vec<Vec<u8>>,
    ) -> Result<Vec<Pinned<H>>, String> {
        if bytes.len() != CURSOR_SLOTS.len() {
            return Err("Incomplete cursor generation".into());
        }
        for (name, bytes) in slot_names().zip(bytes) {
            verify_chain(fs, chain)?;
            let mut file = open_child(fs, &self.dir, &name, false, Access::WriteNew, None)?
                .ok_or("Could not create cursor animation file")?;
            self.file_ids.push(file.info.identity.file_id);
            file.verify(fs)?;
            fs.write(&mut file.handle, &bytes)?;
        }
        pin_slots(fs, chain, &self.dir, Some(&self.file_ids))
    }

    pub fn verify(
        &self,
        fs: &impl RelativeFs<Handle = H>,
        chain: &[Pinned<H>],
        files: &[Pinned<H>],
    ) -> Result<(), String> {
        verify_chain(fs, chain)?;
        self.dir.verify(fs)?;
        if files.len() != CURSOR_SLOTS.len() || files.len() != self.file_ids.len() {
            return Err("Incomplete staged cursor generation".into());
        }
        for (file, &id) in files.iter().zip(&self.file_ids) {
            if file.info.identity.file_id != id {
                return Err("A staged cursor file changed identity".into());
            }
            file.verify(fs)?;
        }
        Ok(())
    }

    pub fn discard(
        self,
        fs: &impl RelativeFs<Handle = H>,
        chain: &[Pinned<H>],
    ) -> Result<(), String> {
        let files = deletion_files(fs, &self.dir, Some(&self.file_ids))?
            .ok_or("Unpublished cursor directory gained unexpected contents")?;
        delete_plan(fs, chain, vec![(self.dir, files)])
    }
}

fn deletion_files<F: RelativeFs>(
    fs: &F,
    dir: &Pinned<F::Handle>,
    staged_ids: Option<&[[u8; 16]]>,
) -> Result<Option<Vec<Pinned<F::Handle>>>, String> {
    dir.verify(fs)?;
    let entries = fs.entries(&dir.handle)?;
    let names: Vec<_> = slot_names().collect();
    let mut files = Vec::new();
    let mut extras = false;
    for entry in entries {
        let Some(index) = names.iter().position(|name| name.units() == entry.name) else {
            extras = true;
            continue;
        };
        if staged_ids.is_some_and(|ids| ids.get(index) != Some(&entry.file_id)) {
            return Err("An unpublished cursor file changed identity".into());
        }
        let file = open_child(
            fs,
            dir,
            &names[index],
            false,
            Access::Delete,
            Some(entry.file_id),
        )?
        .ok_or("Missing cursor animation file during cleanup")?;
        files.push(file);
    }
    if staged_ids.is_some_and(|ids| ids.len() != files.len()) {
        return Err("An unpublished cursor file disappeared".into());
    }
    Ok((!extras).then_some(files)) // Preserve directories containing non-app files.
}

type DeletePlan<H> = Vec<(Pinned<H>, Vec<Pinned<H>>)>;

fn delete_plan<F: RelativeFs>(
    fs: &F,
    chain: &[Pinned<F::Handle>],
    plan: DeletePlan<F::Handle>,
) -> Result<(), String> {
    // Prepare and recheck the entire set before the first deletion. The Windows
    // backend pins every object against rename, replacement and attribute writes.
    verify_chain(fs, chain)?;
    for (dir, files) in &plan {
        dir.verify(fs)?;
        for file in files {
            file.verify(fs)?;
        }
    }
    for (dir, files) in plan {
        for file in files {
            verify_chain(fs, chain)?;
            dir.verify(fs)?;
            file.verify(fs)?;
            fs.delete(&file.handle)?;
        }
        verify_chain(fs, chain)?;
        dir.verify(fs)?;
        if fs.entries(&dir.handle)?.is_empty() {
            fs.delete(&dir.handle)?;
        }
    }
    Ok(())
}

pub(super) fn prune<F: RelativeFs>(
    fs: &F,
    chain: &[Pinned<F::Handle>],
    referenced: &HashSet<Identity>,
    keep: impl Fn(&str) -> bool,
) -> Result<bool, String> {
    verify_chain(fs, chain)?;
    let root = chain.last().unwrap();
    let mut plan: DeletePlan<F::Handle> = Vec::new();
    let mut retained_by_id = false;
    for entry in fs.entries(&root.handle)? {
        let Ok(name) = String::from_utf16(&entry.name) else {
            continue;
        };
        let Ok(segment) = generation_segment(&name) else {
            continue;
        };
        root.verify(fs)?;
        let retain = keep(&name);
        let dir = open_child(
            fs,
            root,
            &segment,
            true,
            if retain {
                Access::Inspect
            } else {
                Access::Delete
            },
            Some(entry.file_id),
        )?
        .ok_or("Missing cursor generation during cleanup")?;
        if referenced.contains(&dir.info.identity) {
            retained_by_id = true;
        } else if !retain {
            if let Some(files) = deletion_files(fs, &dir, None)? {
                if files
                    .iter()
                    .any(|file| referenced.contains(&file.info.identity))
                {
                    retained_by_id = true;
                } else {
                    plan.push((dir, files));
                }
            }
        }
    }
    delete_plan(fs, chain, plan)?;
    Ok(retained_by_id)
}

pub(super) fn remove_empty_leaf<F: RelativeFs>(
    fs: &F,
    chain: &[Pinned<F::Handle>],
) -> Result<(), String> {
    verify_chain(fs, chain)?;
    let dir = chain.last().unwrap();
    if fs.entries(&dir.handle)?.is_empty() {
        verify_chain(fs, chain)?;
        fs.delete(&dir.handle)?;
    }
    Ok(())
}

#[cfg(target_os = "windows")]
pub(super) fn remove_empty_journal_parent<F: RelativeFs>(
    fs: &F,
    chain: &mut Vec<Pinned<F::Handle>>,
    name: &Segment,
) -> Result<(), String> {
    verify_chain(fs, chain)?;
    let dir = chain.pop().ok_or("Missing cursor journal directory")?;
    if !fs.entries(&dir.handle)?.is_empty() {
        return Ok(());
    }
    dir.verify(fs)?;
    let file_id = dir.info.identity.file_id;
    // The publication pin denies delete sharing; cleanup opens only the exact
    // same object relative to the still-pinned ancestor after releasing it.
    drop(dir);
    let parent = chain.last().ok_or("Missing cursor journal ancestor")?;
    let dir = open_child(fs, parent, name, true, Access::Delete, Some(file_id))?
        .ok_or("Missing cursor journal directory during cleanup")?;
    chain.push(dir);
    remove_empty_leaf(fs, chain)
}

#[cfg(test)]
mod tests {
    use super::super::journal::{self, ApplyChange, Journal, RawValue, Snapshot, Staging};
    use super::*;
    use std::cell::{Cell, RefCell};
    use std::path::{Path, PathBuf};

    const GEN: &str = "gen-naiwa-64px-1500dpr-96bmp-0123456789abcdef0123456789abcdef";
    const OTHER: &str = "gen-naiwa-64px-1500dpr-96bmp-0123456789abcdef0123456789abcdea";

    struct Node {
        parent: Option<usize>,
        name: Segment,
        info: Info,
        bytes: Vec<u8>,
    }

    #[derive(Clone, Copy)]
    struct Handle(usize, Access);

    #[derive(Default)]
    struct Disk {
        nodes: RefCell<Vec<Option<Node>>>,
        deletions: RefCell<Vec<usize>>,
        dirs_created: Cell<usize>,
        opens: Cell<usize>,
        writes: Cell<usize>,
        fail_write: Cell<Option<usize>>,
        // Change a directory ID after enumeration, while the deletion set is prepared.
        drift: Cell<Option<(usize, bool)>>,
        journal_collision: RefCell<Option<Vec<u8>>>,
        journal_flushes: RefCell<Vec<usize>>,
    }

    impl Disk {
        fn add(&self, parent: Option<usize>, name: Segment, directory: bool) -> usize {
            let mut nodes = self.nodes.borrow_mut();
            let index = nodes.len();
            nodes.push(Some(Node {
                parent,
                name,
                bytes: Vec::new(),
                info: Info {
                    identity: Identity {
                        volume: 1,
                        file_id: [index as u8 + 1; 16],
                    },
                    directory,
                    reparse: false,
                    single_link: !directory,
                },
            }));
            index
        }

        fn fixture(&self) -> (usize, usize, usize) {
            let root = self.add(None, Segment::literal("volume"), true);
            let roaming = self.add(Some(root), Segment::literal("profile"), true);
            let cache = self.add(Some(roaming), Segment::literal("cursors"), true);
            (root, roaming, cache)
        }

        fn chain(&self, root: usize) -> Result<Vec<Pinned<Handle>>, String> {
            walk(
                self,
                Handle(root, Access::Inspect),
                &[Segment::literal("profile"), Segment::literal("cursors")],
            )
        }

        fn residue(&self) -> (usize, usize, usize) {
            self.nodes
                .borrow()
                .iter()
                .flatten()
                .fold((0, 0, 0), |(dirs, files, bytes), n| {
                    (
                        dirs + usize::from(n.info.directory),
                        files + usize::from(!n.info.directory),
                        bytes + n.bytes.len(),
                    )
                })
        }
    }

    impl RelativeFs for Disk {
        type Handle = Handle;

        fn info(&self, object: &Handle) -> Result<Info, String> {
            self.nodes.borrow()[object.0]
                .as_ref()
                .map(|node| node.info)
                .ok_or_else(|| "No handle".into())
        }

        fn open(
            &self,
            parent: &Handle,
            name: &Segment,
            directory: bool,
            access: Access,
        ) -> Result<Option<Handle>, String> {
            self.opens.set(self.opens.get() + 1);
            assert!(self.info(parent)?.directory);
            let existing = self.nodes.borrow().iter().position(|n| {
                n.as_ref()
                    .is_some_and(|n| n.parent == Some(parent.0) && n.name == *name)
            });
            if matches!(
                access,
                Access::CreateDir | Access::WriteNew | Access::JournalTemp
            ) {
                if existing.is_some() {
                    return Err("Create must not replace existing files".into());
                }
                self.dirs_created
                    .set(self.dirs_created.get() + usize::from(directory));
                Ok(Some(Handle(
                    self.add(Some(parent.0), name.clone(), directory),
                    access,
                )))
            } else {
                Ok(existing.map(|id| Handle(id, access)))
            }
        }

        fn entries(&self, dir: &Handle) -> Result<Vec<Entry>, String> {
            let mut nodes = self.nodes.borrow_mut();
            let entries = nodes
                .iter()
                .flatten()
                .filter(|n| n.parent == Some(dir.0))
                .map(|n| Entry {
                    name: n.name.units().to_vec(),
                    file_id: n.info.identity.file_id,
                })
                .collect();
            if let Some((index, volume)) = self.drift.take() {
                let info = &mut nodes[index].as_mut().unwrap().info;
                if volume {
                    info.identity.volume += 1;
                } else {
                    info.identity.file_id[0] ^= 0xff;
                }
            }
            Ok(entries)
        }

        fn write(&self, file: &mut Handle, bytes: &[u8]) -> Result<(), String> {
            assert!(matches!(file.1, Access::WriteNew));
            let count = self.writes.get() + 1;
            self.writes.set(count);
            let mut nodes = self.nodes.borrow_mut();
            let node = nodes[file.0].as_mut().unwrap();
            if self.fail_write.get() == Some(count) {
                node.bytes.extend(&bytes[..1]);
                return Err("Partial .ani write".into());
            }
            node.bytes.extend(bytes);
            Ok(())
        }

        fn delete(&self, object: &Handle) -> Result<(), String> {
            assert!(matches!(
                object.1,
                Access::Delete | Access::CreateDir | Access::JournalTemp
            ));
            let mut nodes = self.nodes.borrow_mut();
            assert!(!nodes.iter().flatten().any(|n| n.parent == Some(object.0)));
            assert!(nodes[object.0].take().is_some());
            self.deletions.borrow_mut().push(object.0);
            Ok(())
        }
    }

    impl JournalFs for Disk {
        fn write_journal(&self, file: &mut Handle, bytes: &[u8]) -> Result<(), String> {
            assert!(matches!(file.1, Access::JournalTemp));
            self.nodes.borrow_mut()[file.0]
                .as_mut()
                .unwrap()
                .bytes
                .extend_from_slice(bytes);
            Ok(())
        }

        fn flush_journal_data(&self, file: &Handle) -> Result<(), String> {
            assert!(matches!(file.1, Access::JournalTemp));
            Ok(())
        }

        fn rename_no_replace(
            &self,
            file: &Handle,
            parent: &Handle,
            target: &Segment,
        ) -> io::Result<()> {
            if matches!(file.1, Access::JournalTemp) {
                if let Some(bytes) = self.journal_collision.take() {
                    // Enter exactly at publication, after the old handle's archive barrier.
                    assert_eq!(self.journal_flushes.borrow().len(), 1);
                    let newcomer = self.add(Some(parent.0), target.clone(), false);
                    self.nodes.borrow_mut()[newcomer].as_mut().unwrap().bytes = bytes;
                }
            }
            let mut nodes = self.nodes.borrow_mut();
            if nodes
                .iter()
                .flatten()
                .any(|n| n.parent == Some(parent.0) && n.name == *target)
            {
                return Err(io::ErrorKind::AlreadyExists.into());
            }
            let source = nodes[file.0].as_mut().unwrap();
            assert_eq!(source.parent, Some(parent.0));
            source.name = target.clone();
            Ok(())
        }

        fn flush_published_journal(&self, file: &Handle) -> Result<(), String> {
            self.journal_flushes.borrow_mut().push(file.0);
            Ok(())
        }
    }

    #[test]
    fn concurrent_journal_insertion_after_archive_preserves_its_bytes_and_file_id() {
        let valid = include_bytes!("../../tests/windows-cursor/v1.9.2/settled.json");
        assert!(Journal::decode(valid).is_ok());
        for delayed_archive in [false, true] {
            let fs = Disk::default();
            let (root, profile, _) = fs.fixture();
            let chain = fs.chain(root).unwrap();
            let parent = &chain[1];
            let target = Segment::literal("windows-cursor-journal.json");
            let temp = journal_temporary_name();
            let old = fs.add(Some(profile), target.clone(), false);
            let old_bytes = if delayed_archive {
                &include_bytes!("../../tests/windows-cursor/v1.9.2/pending.json")[..]
            } else {
                b"damaged"
            };
            fs.nodes.borrow_mut()[old].as_mut().unwrap().bytes = old_bytes.to_vec();
            let original = open_child(&fs, parent, &target, false, Access::Delete, None)
                .unwrap()
                .unwrap();
            let archive = Segment::literal("damaged-unique.json");
            if !delayed_archive {
                archive_journal(&fs, parent, &original, &target, &archive).unwrap();
            }
            fs.journal_collision.replace(Some(valid.to_vec()));
            let created_before_publish = fs.nodes.borrow().len();
            let mut published = false;
            let result = publish_journal(
                &fs,
                parent,
                &temp,
                &target,
                b"new journal",
                delayed_archive.then_some(&original),
                &mut published,
            );
            assert_eq!(
                result.err().as_deref(),
                Some("Cursor journal publication conflict: destination already exists")
            );
            assert!(!published);
            let newcomer = open_child(&fs, parent, &target, false, Access::Inspect, None)
                .unwrap()
                .unwrap();
            let expected_id = [(created_before_publish + 2) as u8; 16]; // One staging file, then the newcomer.
            assert_eq!(newcomer.identity().file_id, expected_id);
            assert_ne!(original.identity(), newcomer.identity());
            let rollover = journal_rollover(&fs, parent).unwrap();
            let nodes = fs.nodes.borrow();
            assert_eq!(nodes[newcomer.handle.0].as_ref().unwrap().bytes, valid);
            let archived = nodes[old].as_ref().unwrap();
            assert_ne!(archived.name, target);
            assert_eq!(archived.bytes, old_bytes);
            assert_eq!(archived.info.identity, original.identity());
            if delayed_archive {
                assert_eq!(
                    rollover,
                    Some((archived.name.clone(), original.identity().file_id))
                );
            } else {
                assert!(rollover.is_none());
            }
            assert_eq!(*fs.journal_flushes.borrow(), [old]);
            assert!(nodes.iter().flatten().all(|node| node.name != temp));
        }
    }

    #[test]
    fn cache_root_and_intermediate_reparse_points_stop_before_any_delete_or_create() {
        for at_cache_root in [true, false] {
            let disk = Disk::default();
            let (root, profile, cache) = disk.fixture();
            let gen = disk.add(Some(cache), Segment::literal(GEN), true);
            disk.add(Some(gen), slot_names().next().unwrap(), false);
            disk.nodes.borrow_mut()[if at_cache_root { cache } else { profile }]
                .as_mut()
                .unwrap()
                .info
                .reparse = true;
            assert!(disk
                .chain(root)
                .and_then(|chain| prune(&disk, &chain, &HashSet::new(), |_| false))
                .is_err());
            assert!(disk.deletions.borrow().is_empty());
            assert_eq!(disk.dirs_created.get(), 0);
            assert_eq!(disk.residue(), (4, 1, 0));
        }
    }

    #[test]
    fn volume_or_file_id_drift_mid_prune_stops_the_entire_plan() {
        for change_volume in [true, false] {
            let disk = Disk::default();
            let (root, profile, cache) = disk.fixture();
            let gen = disk.add(Some(cache), Segment::literal(GEN), true);
            disk.add(Some(gen), slot_names().next().unwrap(), false);
            let chain = disk.chain(root).unwrap();
            disk.drift.set(Some((profile, change_volume)));
            assert!(prune(&disk, &chain, &HashSet::new(), |_| false).is_err());
            assert!(disk.deletions.borrow().is_empty());
            assert_eq!(disk.residue(), (4, 1, 0));
        }
    }

    #[test]
    fn later_reparse_entry_prevents_deleting_an_earlier_good_generation() {
        let disk = Disk::default();
        let (root, _, cache) = disk.fixture();
        let first = disk.add(Some(cache), Segment::literal(GEN), true);
        let second = disk.add(Some(cache), Segment::literal(OTHER), true);
        let name = slot_names().next().unwrap();
        disk.add(Some(first), name.clone(), false);
        let reparse = disk.add(Some(second), name, false);
        disk.nodes.borrow_mut()[reparse]
            .as_mut()
            .unwrap()
            .info
            .reparse = true;
        assert!(
            prune(&disk, &disk.chain(root).unwrap(), &HashSet::new(), |_| {
                false
            })
            .is_err()
        );
        assert!(disk.deletions.borrow().is_empty());
    }

    #[test]
    fn rejects_invalid_segments_and_non_whitelisted_generations_before_opening() {
        for name in [
            "",
            ".",
            "..",
            "x/ani",
            "x\\ani",
            "x:stream",
            "x\0ani",
            "x\u{001f}ani",
            "x\u{007f}ani",
            "x.",
            "x ",
        ] {
            assert!(
                Segment::new(name.encode_utf16().collect()).is_err(),
                "{name:?}"
            );
        }
        let disk = Disk::default();
        let (root, _, _) = disk.fixture();
        let chain = disk.chain(root).unwrap();
        let opens = disk.opens.get();
        assert!(Draft::create(&disk, &chain, "not-a-generation").is_err());
        assert_eq!(disk.opens.get(), opens);
    }

    #[test]
    fn only_relative_whitelisted_handles_and_empty_generation_are_deleted() {
        let disk = Disk::default();
        let (root, profile, cache) = disk.fixture();
        let chain = disk.chain(root).unwrap();
        let mut draft = Draft::create(&disk, &chain, GEN).unwrap();
        let pins = draft
            .write_and_pin(&disk, &chain, vec![vec![1, 2, 3]; CURSOR_SLOTS.len()])
            .unwrap();
        assert_eq!(pins.len(), CURSOR_SLOTS.len());
        let kept = disk.add(Some(cache), Segment::literal(OTHER), true);
        let user_file = disk.add(Some(kept), Segment::literal("notes.txt"), false);
        let outside = disk.add(Some(profile), slot_names().next().unwrap(), false);
        prune(&disk, &chain, &HashSet::new(), |_| false).unwrap();
        let deleted = disk.deletions.borrow();
        assert_eq!(deleted.len(), CURSOR_SLOTS.len() + 1);
        assert!(deleted.contains(&draft.dir.handle.0));
        assert!(![outside, user_file, kept, cache]
            .iter()
            .any(|id| deleted.contains(id)));
        assert_eq!(disk.residue(), (4, 2, 0));
    }

    #[test]
    fn registered_alias_retains_its_generation_by_volume_and_file_id() {
        let disk = Disk::default();
        let (root, _, cache) = disk.fixture();
        let (first, second) = (
            disk.add(Some(cache), Segment::literal(GEN), true),
            disk.add(Some(cache), Segment::literal(OTHER), true),
        );
        let name = slot_names().next().unwrap();
        let referenced = disk.add(Some(first), name.clone(), false);
        let unrelated = disk.add(Some(second), name, false);
        let mut other_volume = disk
            .info(&Handle(unrelated, Access::Read))
            .unwrap()
            .identity;
        other_volume.volume += 1;
        let identities = HashSet::from([
            disk.info(&Handle(referenced, Access::Read))
                .unwrap()
                .identity,
            other_volume,
        ]);
        // No string-prefix match for either path.
        assert!(prune(&disk, &disk.chain(root).unwrap(), &identities, |_| false).unwrap());
        assert_eq!(*disk.deletions.borrow(), [unrelated, second]);
        assert_eq!(disk.residue(), (4, 1, 0));
    }

    #[test]
    fn generation_replaced_after_enumeration_is_never_deleted() {
        let disk = Disk::default();
        let (root, _, cache) = disk.fixture();
        let dir = disk.add(Some(cache), Segment::literal(GEN), true);
        disk.add(Some(dir), slot_names().next().unwrap(), false);
        let chain = disk.chain(root).unwrap();
        disk.drift.set(Some((dir, false)));
        assert!(prune(&disk, &chain, &HashSet::new(), |_| false).is_err());
        assert!(disk.deletions.borrow().is_empty());
    }

    struct TestStage<'a> {
        disk: &'a Disk,
        chain: Vec<Pinned<Handle>>,
        draft: Option<Draft<Handle>>,
        journal: PathBuf,
        preload_fails: bool,
        publish_fails: bool,
    }

    impl Staging for TestStage<'_> {
        fn stage(&mut self) -> Result<(), String> {
            self.draft = Some(Draft::create(self.disk, &self.chain, GEN)?);
            let draft = self.draft.as_mut().unwrap();
            let files = draft.write_and_pin(
                self.disk,
                &self.chain,
                vec![vec![1, 2, 3]; CURSOR_SLOTS.len()],
            )?;
            draft.verify(self.disk, &self.chain, &files)?;
            if self.preload_fails {
                return Err("Native .ani preload failed".into());
            }
            Ok(())
        }

        fn discard(&mut self) -> Result<(), String> {
            self.draft.take().unwrap().discard(self.disk, &self.chain)
        }

        fn save_journal(
            &self,
            journal: &Journal,
            published_on_disk: &mut bool,
        ) -> Result<(), String> {
            if self.publish_fails && journal.pending.is_none() {
                return Err("journal publication".into());
            }
            journal.save_tracked(&self.journal, published_on_disk)
        }
    }

    fn prepare<'a>(
        disk: &'a Disk,
        root: usize,
        path: &Path,
        before: Snapshot,
        preload_fails: bool,
    ) -> Result<(TestStage<'a>, Journal, ApplyChange), String> {
        let chain = disk.chain(root)?;
        let journal = Journal::read(path)?;
        use super::super::recovery::{baseline, Baseline, SlotEvidence};
        let evidence =
            before
                .slots
                .each_ref()
                .map(|value| match value.evidence_text().as_deref() {
                    Some(path) if path.starts_with(r"C:\profile\cursors\") => {
                        SlotEvidence::Owned("old".into())
                    }
                    Some(path) if !path.is_empty() => SlotEvidence::External,
                    _ => SlotEvidence::Empty,
                });
        if baseline(&evidence, before.has_name("VibePaw"), false) != Baseline::External {
            return Err("Not an external baseline".into());
        }
        let mut after = before.clone();
        for (value, slot) in after.slots.iter_mut().zip(CURSOR_SLOTS) {
            *value = RawValue::wide(
                format!(r"C:\profile\cursors\{GEN}\{}", slot.ani_filename).encode_utf16(),
            );
        }
        Ok((
            TestStage {
                disk,
                chain,
                draft: None,
                journal: path.to_owned(),
                preload_fails,
                publish_fails: false,
            },
            journal,
            ApplyChange {
                before,
                after,
                active: None,
            },
        ))
    }

    #[cfg(unix)]
    struct TestProfile<'a>(&'a Path);

    #[cfg(unix)]
    impl RelativeFs for TestProfile<'_> {
        type Handle = File;

        fn info(&self, handle: &File) -> Result<Info, String> {
            use std::os::unix::fs::MetadataExt;

            let metadata = handle.metadata().map_err(|e| e.to_string())?;
            let mut file_id = [0; 16];
            file_id[..8].copy_from_slice(&metadata.ino().to_le_bytes());
            Ok(Info {
                identity: Identity {
                    volume: metadata.dev(),
                    file_id,
                },
                directory: metadata.is_dir(),
                reparse: metadata.is_symlink(),
                single_link: metadata.nlink() == 1,
            })
        }

        fn open(
            &self,
            _: &File,
            name: &Segment,
            directory: bool,
            access: Access,
        ) -> Result<Option<File>, String> {
            assert!(!directory && matches!(access, Access::Lock));
            // Unix equivalent of FILE_OPEN_IF: create or reuse without truncation.
            let path = self.0.join(String::from_utf16(name.units()).unwrap());
            File::options()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(path)
                .map(Some)
                .map_err(|e| e.to_string())
        }

        fn entries(&self, _: &File) -> Result<Vec<Entry>, String> {
            unreachable!("preflight must not enumerate the cache")
        }

        fn write(&self, _: &mut File, _: &[u8]) -> Result<(), String> {
            unreachable!("preflight must not write the lock")
        }

        fn delete(&self, _: &File) -> Result<(), String> {
            unreachable!("preflight must not delete the lock")
        }
    }

    #[cfg(unix)]
    fn profile_contents(root: &Path) -> (Vec<(PathBuf, Option<u64>)>, u64) {
        fn scan(root: &Path, dir: &Path, entries: &mut Vec<(PathBuf, Option<u64>)>) {
            for child in std::fs::read_dir(dir).unwrap() {
                let child = child.unwrap();
                let path = child.path();
                let metadata = child.metadata().unwrap();
                let bytes = (!metadata.is_dir()).then(|| metadata.len());
                entries.push((path.strip_prefix(root).unwrap().into(), bytes));
                if bytes.is_none() {
                    scan(root, &path, entries);
                }
            }
        }
        let mut entries = Vec::new();
        scan(root, root, &mut entries);
        entries.sort_unstable();
        let bytes = entries.iter().filter_map(|(_, bytes)| *bytes).sum();
        (entries, bytes)
    }

    #[cfg(unix)]
    #[test]
    fn preflight_refusals_reuse_one_real_empty_profile_lock_without_generations_or_animations() {
        for reason in ["legacy", "unmanaged", "corrupt"] {
            let disk = Disk::default();
            let (root, ..) = disk.fixture();
            let temp = tempfile::tempdir().unwrap();
            let app = temp.path().join("com.arong.vibepaw");
            let path = app.join("windows-cursor-journal.json");
            let mut before = Snapshot::default();
            match reason {
                "legacy" => before.name = RawValue::wide("VibePaw".encode_utf16()),
                "unmanaged" => {
                    before.slots[2] =
                        RawValue::wide(r"C:\profile\cursors\old\arrow.ani".encode_utf16())
                }
                "corrupt" => {
                    std::fs::create_dir(&app).unwrap();
                    std::fs::write(&path, b"not a journal").unwrap();
                }
                _ => unreachable!(),
            }
            let (mut expected_items, expected_bytes) = profile_contents(temp.path());
            expected_items.push((PROFILE_LOCK.into(), Some(0)));
            expected_items.sort_unstable();
            let expected = (expected_items, expected_bytes);
            let fs = TestProfile(temp.path());
            let chain = walk(&fs, File::open(temp.path()).unwrap(), &[]).unwrap();
            let lock_path = temp.path().join(PROFILE_LOCK);
            let mut lock_id = None;
            assert!(!lock_path.exists());
            for _ in 0..3 {
                let error = journal::apply_staged(
                    || {
                        let lock = open_lock(&fs, &chain)?;
                        let id = fs.info(&lock)?.identity;
                        assert_eq!(*lock_id.get_or_insert(id), id, "lock was replaced");
                        let other = File::options()
                            .read(true)
                            .write(true)
                            .open(&lock_path)
                            .unwrap();
                        assert_eq!(
                            fs2::FileExt::try_lock_exclusive(&other).unwrap_err().kind(),
                            std::io::ErrorKind::WouldBlock,
                        );
                        prepare(&disk, root, &path, before.clone(), false)
                    },
                    |_, _, _| panic!("registry changed after {reason} refusal"),
                )
                .err()
                .expect("preflight must refuse");
                if reason == "corrupt" {
                    assert!(error.to_string().contains("damaged"));
                } else {
                    assert_eq!(error.to_string(), "Not an external baseline");
                }
                let contents = profile_contents(temp.path());
                assert!(contents.0.iter().all(|(path, _)| {
                    !path
                        .file_name()
                        .unwrap()
                        .to_string_lossy()
                        .starts_with("gen-")
                        && path.extension().is_none_or(|ext| ext != "ani")
                }));
                assert_eq!(contents, expected, "{reason}");
                assert_eq!(
                    (disk.dirs_created.get(), disk.writes.get(), disk.residue()),
                    (0, 0, (3, 0, 0))
                );
            }
        }
    }

    #[test]
    fn pre_pending_write_preload_and_journal_save_failures_discard_the_whole_generation() {
        for fault in ["write", "preload", "pending save"] {
            let disk = Disk::default();
            let (root, ..) = disk.fixture();
            let temp = tempfile::tempdir().unwrap();
            let path = temp.path().join("journal");
            if fault == "write" {
                disk.fail_write.set(Some(6));
            }
            assert!(journal::apply_staged(
                || {
                    let (mut stage, j, change) =
                        prepare(&disk, root, &path, Snapshot::default(), fault == "preload")?;
                    if fault == "pending save" {
                        stage.journal = path.join("missing-parent").join("journal");
                    }
                    Ok((stage, j, change))
                },
                |_, _, _| panic!("pre-pending failure must not write the registry")
            )
            .is_err());
            assert_eq!(disk.dirs_created.get(), 1);
            assert_eq!(disk.writes.get(), if fault == "write" { 6 } else { 17 });
            assert_eq!(disk.residue(), (3, 0, 0));
            assert!(!path.exists());
        }
    }

    #[test]
    fn published_pending_retains_all_files_after_write_refresh_or_publication_failure() {
        for fault in ["registry write", "cursor refresh", "journal publication"] {
            let disk = Disk::default();
            let (root, ..) = disk.fixture();
            let temp = tempfile::tempdir().unwrap();
            let path = temp.path().join("journal");
            let original = Snapshot::default();
            let mut registry = original.clone();
            let mut calls = Vec::new();
            let result = journal::apply_staged(
                || {
                    let (mut stage, journal, change) =
                        prepare(&disk, root, &path, original.clone(), false)?;
                    stage.publish_fails = fault == "journal publication";
                    Ok((stage, journal, change))
                },
                |attempted, wanted, rollback| {
                    assert!(Journal::read(&path).unwrap().pending.is_some());
                    calls.push(rollback);
                    if rollback {
                        assert!(registry.slots.iter().any(|value| value.present));
                        assert!(attempted.slots.iter().all(|value| value.present));
                        registry.clone_from(wanted);
                        Ok(())
                    } else {
                        if fault == "registry write" {
                            registry.slots[0].clone_from(&wanted.slots[0]);
                        } else {
                            registry.clone_from(wanted);
                        }
                        if fault == "journal publication" {
                            Ok(())
                        } else {
                            Err(fault.into())
                        }
                    }
                },
            );
            assert_eq!(
                result.err().map(|error| error.to_string()).as_deref(),
                Some(fault)
            );
            assert_eq!(registry, original);
            assert_eq!(calls, [false, true]);
            assert!(Journal::read(&path).unwrap().pending.is_some());
            assert_eq!(disk.residue(), (4, 17, 51));
            assert!(disk.deletions.borrow().is_empty());
        }
    }

    #[test]
    fn removing_a_new_empty_cache_leaf_does_not_delete_its_parent() {
        let disk = Disk::default();
        let (root, ..) = disk.fixture();
        let mut chain = disk.chain(root).unwrap();
        let dir = open_child(
            &disk,
            chain.last().unwrap(),
            &Segment::literal("new"),
            true,
            Access::CreateDir,
            None,
        )
        .unwrap()
        .unwrap();
        chain.push(dir);
        remove_empty_leaf(&disk, &chain).unwrap();
        assert_eq!(disk.residue(), (3, 0, 0));
    }
}
