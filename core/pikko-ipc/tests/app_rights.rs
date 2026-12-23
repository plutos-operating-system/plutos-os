//! The namespace table is written by hand; this keeps it in step with
//! itself and with the built-in apps.

use pikko_ipc::app_rights::{APP_NAMESPACES, NOT_FRAMEWORK_APPS, table_problems};
use pikko_ipc::pap_rights::BUILTIN_APPS;

#[test]
fn the_real_table_is_consistent() {
    let problems = table_problems(APP_NAMESPACES, NOT_FRAMEWORK_APPS, BUILTIN_APPS);
    assert!(problems.is_empty(), "{problems:#?}");
}

#[test]
fn each_problem_is_found() {
    let namespaces: &[(&str, &[&str])] = &[
        ("org.example.A", &["a", "app_x"]),
        ("org.example.A", &[]),
        ("org.example.B", &["a", "pap"]),
    ];
    let exempt = &[
        ("org.example.B", ""),
        ("org.example.B", "why"),
        ("org.example.C", "why"),
    ];
    let problems = table_problems(namespaces, exempt, &["org.example.A"]);
    assert_eq!(
        problems,
        [
            "app_x is the host's",
            "org.example.A has more than one line",
            "org.example.B has a line in APP_NAMESPACES but not in BUILTIN_APPS",
            "a is given to more than one app",
            "pap is the host's",
            "org.example.B doesn't say why it has no manifest",
            "org.example.B is in NOT_FRAMEWORK_APPS more than once",
            "org.example.C is in NOT_FRAMEWORK_APPS but has no line in APP_NAMESPACES",
        ]
    );
}
