use plans_only_guard::{Verdict, verdict};
use proptest::prelude::*;

fn plan_only_reference(paths: &[String]) -> bool {
    !paths.is_empty()
        && paths.iter().all(|path| {
            let mut segments = path.split('/');
            segments.next() == Some("docs")
                && segments.next() == Some("plans")
                && segments.next().is_some()
        })
}

fn segment() -> impl Strategy<Value = String> {
    prop_oneof![
        Just(String::from("docs")),
        Just(String::from("plans")),
        Just(String::from("plansX")),
        Just(String::from("plan")),
        Just(String::new()),
        "[a-z0-9._-]{1,6}".prop_map(|text| text),
    ]
}

fn path() -> impl Strategy<Value = String> {
    prop::collection::vec(segment(), 0..5).prop_map(|segments| segments.join("/"))
}

#[test]
fn prefix_edges_decide_the_verdict() {
    let cases: &[(&str, Verdict)] = &[
        ("docs/plans/1-plan.md", Verdict::PlansOnly),
        ("docs/plans/nested/2-plan.md", Verdict::PlansOnly),
        ("docs/plans/", Verdict::PlansOnly),
        ("docs/plans", Verdict::Other),
        ("docs/plansX/1-plan.md", Verdict::Other),
        ("docs/plan/1-plan.md", Verdict::Other),
        ("src/x.rs", Verdict::Other),
        ("", Verdict::Other),
        ("/docs/plans/1-plan.md", Verdict::Other),
    ];
    for (path, expected) in cases {
        assert_eq!(*expected, verdict(std::iter::once(*path)), "path {path:?}");
    }
}

#[test]
fn empty_diff_is_not_plans_only() {
    assert_eq!(Verdict::Other, verdict(std::iter::empty::<&str>()));
}

#[test]
fn one_outside_path_outweighs_plan_paths() {
    assert_eq!(
        Verdict::Other,
        verdict(["docs/plans/1-plan.md", "src/x.rs"])
    );
}

proptest! {
    #[test]
    fn verdict_follows_the_rule(paths in prop::collection::vec(path(), 0..6)) {
        let expected = if plan_only_reference(&paths) {
            Verdict::PlansOnly
        } else {
            Verdict::Other
        };
        prop_assert_eq!(expected, verdict(paths.iter().map(String::as_str)), "paths = {:?}", paths);
    }
}
