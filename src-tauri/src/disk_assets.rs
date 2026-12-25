//! Load the frontend from a directory instead of from inside the binary.
//! Fork-only and only in `webrtc-spike` builds; see "Fast test builds" in PATCHES.md.
//!
//! Tauri compiles the built frontend into the binary, so changing one line of
//! TypeScript recompiles this crate. With `QUARK_DIST_DIR` set to a Vite output
//! directory, `nix/webrtc-dev.nix` can build the two halves separately. Without
//! it, the embedded frontend is used as usual.

use std::borrow::Cow;
use std::path::{Component, Path, PathBuf};

use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::{Assets, Context, Runtime};

const DIST_ENV: &str = "QUARK_DIST_DIR";

pub fn apply<R: Runtime>(mut context: Context<R>) -> Context<R> {
    if let Some(root) = std::env::var_os(DIST_ENV).map(PathBuf::from) {
        if root.join("index.html").is_file() {
            eprintln!("[quark] loading the frontend from {}", root.display());
            context.set_assets(Box::new(DiskAssets { root }));
        } else {
            eprintln!(
                "[quark] {DIST_ENV}: no index.html in {}, using the built-in frontend",
                root.display()
            );
        }
    }
    context
}

struct DiskAssets {
    root: PathBuf,
}

impl DiskAssets {
    /// The file for a key such as `/assets/main.js`, or `None` if it would leave
    /// the directory.
    fn path(&self, key: &str) -> Option<PathBuf> {
        let relative = Path::new(key.trim_start_matches('/'));
        relative
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
            .then(|| self.root.join(relative))
    }
}

impl<R: Runtime> Assets<R> for DiskAssets {
    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        std::fs::read(self.path(key.as_ref())?).ok().map(Cow::Owned)
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        let mut found = Vec::new();
        let mut dirs = vec![self.root.clone()];
        while let Some(dir) = dirs.pop() {
            for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    dirs.push(path);
                } else if let Ok(relative) = path.strip_prefix(&self.root) {
                    found.push((format!("/{}", relative.display()), path));
                }
            }
        }
        Box::new(found.into_iter().filter_map(|(key, path)| {
            Some((Cow::Owned(key), Cow::Owned(std::fs::read(path).ok()?)))
        }))
    }

    /// The CSP allows `'self'` only and Vite emits no inline script or style, so
    /// there is nothing to hash.
    fn csp_hashes(&self, _: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serves_files_below_the_directory_only() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("dist");
        std::fs::create_dir_all(root.join("assets")).unwrap();
        std::fs::write(root.join("index.html"), "page").unwrap();
        std::fs::write(root.join("assets/main.js"), "script").unwrap();
        std::fs::write(tmp.path().join("secret"), "secret").unwrap();
        let assets = DiskAssets { root };
        let assets: &dyn Assets<tauri::Wry> = &assets;

        assert_eq!(assets.get(&"/assets/main.js".into()).unwrap(), &b"script"[..]);
        assert!(assets.get(&"/missing.js".into()).is_none());
        let outside = DiskAssets { root: tmp.path().join("dist") };
        assert!(outside.path("/../secret").is_none());

        let mut keys: Vec<_> = assets.iter().map(|(key, _)| key.into_owned()).collect();
        keys.sort();
        assert_eq!(keys, ["/assets/main.js", "/index.html"]);
    }
}
