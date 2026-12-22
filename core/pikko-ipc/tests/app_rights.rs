//! The namespace table is written by hand; this keeps it in step with
//! itself and with the built-in apps.

use std::collections::BTreeSet;

use pikko_ipc::app_rights::{APP_NAMESPACES, NOT_FRAMEWORK_APPS};
use pikko_ipc::pap_rights::BUILTIN_APPS;

#[test]
fn the_real_table_is_consistent() {
    let mut ids = BTreeSet::new();
    let mut granted = BTreeSet::new();
    for (id, namespaces) in APP_NAMESPACES {
        assert!(BUILTIN_APPS.contains(id), "{id} is a built-in app");
        assert!(ids.insert(*id), "{id} has one line");
        for ns in *namespaces {
            assert!(granted.insert(*ns), "{ns} is given to one app only");
            let first_word = ns.split('_').next();
            assert!(
                first_word != Some("app") && first_word != Some("pap"),
                "{ns} is the host's"
            );
        }
    }
    let mut exempt = BTreeSet::new();
    for (id, why) in NOT_FRAMEWORK_APPS {
        assert!(ids.contains(id), "{id} has a line in APP_NAMESPACES");
        assert!(exempt.insert(*id), "{id} is exempt once");
        assert!(!why.is_empty(), "{id} says why it is exempt");
    }
}
