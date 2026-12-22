//! The rights check: manifests ask for namespaces, the hand-written table
//! gives them.

use plutos_app::rights::{Grants, RightsError, check};

fn claims(list: &[(&str, &[&str])]) -> Vec<(String, Vec<String>)> {
    list.iter()
        .map(|(id, owns)| (id.to_string(), owns.iter().map(|s| s.to_string()).collect()))
        .collect()
}

const NO_EXEMPT: &[(&str, &str)] = &[];

#[test]
fn a_granted_claim_passes() {
    let grants = Grants {
        namespaces: &[("org.x.Zip", &["zip", "zip_job"]), ("org.x.Term", &[])],
        exempt: &[("org.x.Term", "a native window")],
    };
    assert_eq!(
        check(&claims(&[("org.x.Zip", &["zip", "zip_job"])]), &grants),
        Ok(())
    );
    // A claim may ask for less than the table gives.
    assert_eq!(check(&claims(&[("org.x.Zip", &["zip"])]), &grants), Ok(()));
}

#[test]
fn not_granted() {
    let grants = Grants {
        namespaces: &[("org.x.Zip", &["zip"])],
        exempt: NO_EXEMPT,
    };
    assert_eq!(
        check(&claims(&[("org.x.Zip", &["zip", "files"])]), &grants),
        Err(vec![RightsError::NotGranted {
            app: "org.x.Zip".into(),
            ns: "files".into()
        }])
    );
    // An app the table doesn't name gets nothing.
    assert_eq!(
        check(
            &claims(&[("org.x.Zip", &["zip"]), ("org.x.Hello", &["hello"])]),
            &grants
        ),
        Err(vec![RightsError::NotGranted {
            app: "org.x.Hello".into(),
            ns: "hello".into()
        }])
    );
    // A page-only app the table doesn't name needs no line.
    assert_eq!(
        check(
            &claims(&[("org.x.Zip", &["zip"]), ("org.x.Page", &[])]),
            &grants
        ),
        Ok(())
    );
}

#[test]
fn claimed_twice() {
    let grants = Grants {
        namespaces: &[("org.x.Zip", &["zip"]), ("org.x.Other", &[])],
        exempt: NO_EXEMPT,
    };
    let errors = check(
        &claims(&[("org.x.Zip", &["zip"]), ("org.x.Other", &["zip"])]),
        &grants,
    )
    .unwrap_err();
    assert!(
        errors.contains(&RightsError::ClaimedTwice {
            ns: "zip".into(),
            first: "org.x.Zip".into(),
            second: "org.x.Other".into()
        }),
        "{errors:?}"
    );
}

#[test]
fn orphan() {
    let grants = Grants {
        namespaces: &[("org.x.Zip", &["zip"]), ("org.x.Gone", &["gone"])],
        exempt: NO_EXEMPT,
    };
    assert_eq!(
        check(&claims(&[("org.x.Zip", &["zip"])]), &grants),
        Err(vec![RightsError::Orphan {
            app: "org.x.Gone".into()
        }])
    );
}

#[test]
fn granted_twice() {
    let grants = Grants {
        namespaces: &[("org.x.Zip", &["zip"]), ("org.x.Other", &["zip"])],
        exempt: NO_EXEMPT,
    };
    assert_eq!(
        check(
            &claims(&[("org.x.Zip", &["zip"]), ("org.x.Other", &[])]),
            &grants
        ),
        Err(vec![RightsError::GrantedTwice { ns: "zip".into() }])
    );
}

#[test]
fn reserved() {
    // A manifest can't claim the host's namespaces...
    let grants = Grants {
        namespaces: &[("org.x.Zip", &[])],
        exempt: NO_EXEMPT,
    };
    assert_eq!(
        check(&claims(&[("org.x.Zip", &["app"])]), &grants),
        Err(vec![RightsError::Reserved { ns: "app".into() }])
    );
    // ...and the table can't give them.
    let grants = Grants {
        namespaces: &[("org.x.Zip", &["pap"])],
        exempt: NO_EXEMPT,
    };
    assert_eq!(
        check(&claims(&[("org.x.Zip", &[])]), &grants),
        Err(vec![RightsError::Reserved { ns: "pap".into() }])
    );
    // Both at once is one mistake.
    assert_eq!(
        check(&claims(&[("org.x.Zip", &["pap"])]), &grants),
        Err(vec![RightsError::Reserved { ns: "pap".into() }])
    );
}

#[test]
fn exempt_has_manifest() {
    let grants = Grants {
        namespaces: &[("org.x.Term", &[])],
        exempt: &[("org.x.Term", "a native window")],
    };
    assert_eq!(check(&[], &grants), Ok(()));
    assert_eq!(
        check(&claims(&[("org.x.Term", &[])]), &grants),
        Err(vec![RightsError::ExemptHasManifest {
            app: "org.x.Term".into()
        }])
    );
}

#[test]
fn every_error_is_listed_and_said_in_words() {
    let grants = Grants {
        namespaces: &[("org.x.Gone", &["gone"]), ("org.x.Term", &[])],
        exempt: &[("org.x.Term", "a native window")],
    };
    let errors = check(
        &claims(&[("org.x.Hello", &["hello"]), ("org.x.Term", &[])]),
        &grants,
    )
    .unwrap_err();
    assert_eq!(errors.len(), 3, "{errors:?}");
    for e in &errors {
        let words = e.to_string();
        assert!(words.contains("org.x."), "{words}");
    }
}

#[test]
fn the_real_table_takes_the_monitor() {
    let grants = Grants {
        namespaces: pikko_ipc::app_rights::APP_NAMESPACES,
        exempt: pikko_ipc::app_rights::NOT_FRAMEWORK_APPS,
    };
    assert_eq!(
        check(&claims(&[("org.pikkoos.Monitor", &["monitor"])]), &grants),
        Ok(())
    );
    // Another app can't take the Monitor's namespace.
    assert!(
        check(
            &claims(&[
                ("org.pikkoos.Monitor", &["monitor"]),
                ("org.pikkoos.Notes", &["monitor"])
            ]),
            &grants
        )
        .is_err()
    );
}
