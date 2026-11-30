use std::fs;
use std::path::Path;
use std::process::{Command, Output};

use tempfile::TempDir;

const BIN: &str = env!("CARGO_BIN_EXE_plans-only-guard");

struct Repo {
    dir: TempDir,
}

impl Repo {
    fn new() -> Self {
        let repo = Self {
            dir: TempDir::new().expect("temp dir"),
        };
        repo.git(&["init", "-q", "-b", "main"]);
        repo
    }

    fn write(&self, relative: &str, content: &str) {
        let path = self.dir.path().join(relative);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).expect("create parent directory");
        }
        fs::write(path, content).expect("write file");
    }

    fn delete(&self, relative: &str) {
        fs::remove_file(self.dir.path().join(relative)).expect("delete file");
    }

    fn rename(&self, from: &str, to: &str) {
        let target = self.dir.path().join(to);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).expect("create parent directory");
        }
        fs::rename(self.dir.path().join(from), target).expect("rename file");
    }

    fn git(&self, args: &[&str]) -> String {
        let output = Command::new("git")
            .args([
                "-c",
                "user.name=plans-only-guard",
                "-c",
                "user.email=guard@example.invalid",
                "-c",
                "commit.gpgsign=false",
            ])
            .arg("-C")
            .arg(self.dir.path())
            .args(args)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_AUTHOR_DATE", "2000-01-01T00:00:00 +0000")
            .env("GIT_COMMITTER_DATE", "2000-01-01T00:00:00 +0000")
            .output()
            .expect("run git");
        assert!(
            output.status.success(),
            "git {args:?} failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8_lossy(&output.stdout).trim().to_owned()
    }

    fn commit(&self, message: &str) -> String {
        self.git(&["add", "-A", "."]);
        self.git(&["commit", "-q", "-m", message]);
        self.git(&["rev-parse", "HEAD"])
    }

    fn guard(&self, base: &str, head: &str) -> Output {
        guard_in(self.dir.path(), &[base, head])
    }
}

fn guard_in(directory: &Path, arguments: &[&str]) -> Output {
    Command::new(BIN)
        .args(arguments)
        .current_dir(directory)
        .output()
        .expect("run plans-only-guard")
}

fn assert_exit(output: &Output, want: i32) {
    assert_eq!(
        Some(want),
        output.status.code(),
        "exit status; stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );
}

fn stderr(output: &Output) -> String {
    String::from_utf8_lossy(&output.stderr).into_owned()
}

#[test]
fn plan_added_only_exits_one() {
    let repo = Repo::new();
    repo.write("README.md", "base\n");
    let base = repo.commit("base");
    repo.write("docs/plans/1-plan.md", "# plan\n");
    let head = repo.commit("plan");

    let output = repo.guard(&base, &head);

    assert_exit(&output, 1);
    let message = stderr(&output);
    assert_eq!(1, message.lines().count(), "stderr: {message:?}");
    assert!(
        message.contains(&format!("{base}..{head}")),
        "stderr: {message:?}"
    );
}

#[test]
fn plan_deleted_only_exits_one() {
    let repo = Repo::new();
    repo.write("docs/plans/1-plan.md", "# plan\n");
    let base = repo.commit("base");
    repo.delete("docs/plans/1-plan.md");
    let head = repo.commit("drop the plan");

    assert_exit(&repo.guard(&base, &head), 1);
}

#[test]
fn plan_and_code_exits_zero() {
    let repo = Repo::new();
    repo.write("README.md", "base\n");
    let base = repo.commit("base");
    repo.write("docs/plans/1-plan.md", "# plan\n");
    repo.write("src/lib.rs", "pub fn f() {}\n");
    let head = repo.commit("plan and code");

    assert_exit(&repo.guard(&base, &head), 0);
}

#[test]
fn code_only_exits_zero() {
    let repo = Repo::new();
    repo.write("README.md", "base\n");
    let base = repo.commit("base");
    repo.write("src/lib.rs", "pub fn f() {}\n");
    let head = repo.commit("code");

    assert_exit(&repo.guard(&base, &head), 0);
}

#[test]
fn unchanged_range_exits_zero() {
    let repo = Repo::new();
    repo.write("docs/plans/1-plan.md", "# plan\n");
    let head = repo.commit("base");

    assert_exit(&repo.guard(&head, &head), 0);
}

#[test]
fn plan_renamed_to_code_exits_zero() {
    let repo = Repo::new();
    repo.write("docs/plans/1-plan.md", "# plan\n");
    let base = repo.commit("base");
    repo.rename("docs/plans/1-plan.md", "src/plan.rs");
    let head = repo.commit("move the plan");

    assert_exit(&repo.guard(&base, &head), 0);
}

#[test]
fn unknown_revision_exits_two() {
    let repo = Repo::new();
    repo.write("README.md", "base\n");
    let base = repo.commit("base");

    let output = repo.guard(&base, "no-such-revision");

    assert_exit(&output, 2);
    assert_ne!(stderr(&output), "");
}

#[test]
fn outside_a_repository_exits_two() {
    let directory = TempDir::new().expect("temp dir");

    let output = guard_in(directory.path(), &["main", "main"]);

    assert_exit(&output, 2);
    assert_ne!(stderr(&output), "");
}

#[test]
fn wrong_argument_count_exits_two() {
    let repo = Repo::new();
    repo.write("README.md", "base\n");
    let head = repo.commit("base");

    for arguments in [vec![], vec![head.as_str()], vec![&head, &head, &head]] {
        assert_exit(&guard_in(repo.dir.path(), &arguments), 2);
    }
}
