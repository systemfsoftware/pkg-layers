const PLANS_DIR: &str = "docs/plans/";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    PlansOnly,
    Other,
}

fn is_plan(path: &str) -> bool {
    path.starts_with(PLANS_DIR)
}

#[must_use]
pub fn verdict<'a>(paths: impl IntoIterator<Item = &'a str>) -> Verdict {
    let mut changed = false;
    for path in paths {
        changed = true;
        if !is_plan(path) {
            return Verdict::Other;
        }
    }
    if changed {
        Verdict::PlansOnly
    } else {
        Verdict::Other
    }
}
