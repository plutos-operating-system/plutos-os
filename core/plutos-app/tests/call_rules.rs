//! The call rules, checked through a `Call` type's TypeScript form.
// The types here are only looked at, never made.
#![allow(dead_code)]

use plutos_app::testing::call_rule_problems;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Serialize, Deserialize, TS)]
#[serde(tag = "call", content = "args", rename_all = "snake_case")]
enum GoodCall {
    GoodView,
    GoodOpen {
        token: String,
        count: u32,
        names: Vec<String>,
        at: Option<u64>,
        key: String,
        inner: Inner,
    },
}

#[derive(Serialize, Deserialize, TS)]
struct Inner {
    id: String,
}

#[derive(Serialize, Deserialize, TS)]
struct Script {
    script: String,
}

#[derive(Serialize, Deserialize, TS)]
#[serde(tag = "call", content = "args", rename_all = "snake_case")]
enum BadCall {
    OpenAt { path: String },
    SignIn { api_key: String },
    SetLevel { level: f64 },
    MaybeLevel { level: Option<f32> },
    ListLevels { levels: Vec<f64> },
    RunInner { inner: Script },
}

#[test]
fn a_call_type_that_keeps_the_rules_passes() {
    assert_eq!(call_rule_problems::<GoodCall>(), Vec::<String>::new());
}

#[test]
fn each_broken_rule_is_named() {
    let problems = call_rule_problems::<BadCall>().join("\n");
    for what in ["`path`", "`api_key`", "f64", "f32", "`script`"] {
        assert!(problems.contains(what), "{what} not named in:\n{problems}");
    }
}
