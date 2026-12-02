use std::sync::{Arc, Mutex};
use std::time::Duration;

use super::super::chain::{chosen_device, Chain, OwnExclusion, TapOps, EXCLUDE_TRIES};
use super::super::gate::{SilenceWatch, SILENT_AFTER};
use crate::CaptureError;

#[test]
fn a_chosen_device_that_is_gone_is_refused_not_widened() {
    let find = |uid: &str| (uid == "headset").then_some(7);
    assert_eq!(chosen_device(None, find), Ok(None));
    assert_eq!(chosen_device(Some("headset"), find), Ok(Some(7)));
    let gone = chosen_device(Some("gone"), find);
    assert_eq!(gone, Err(CaptureError::NoDevice));
}

#[test]
fn this_process_is_excluded_whenever_it_appears() {
    let mut own = OwnExclusion::new(None);
    assert!(own.keep(None, |_| unreachable!()));
    // It appears after the tap was made.
    let mut asked = Vec::new();
    for _ in 0..3 {
        assert!(own.keep(Some(5), |object| {
            asked.push(object);
            true
        }));
    }
    assert_eq!(asked, [5]);
    // Excluded when the tap was made: nothing to do.
    assert!(OwnExclusion::new(Some(5)).keep(Some(5), |_| unreachable!()));
    // It cannot be excluded: given up after a few tries.
    for attempt in 1..=EXCLUDE_TRIES {
        assert_eq!(own.keep(Some(6), |_| false), attempt < EXCLUDE_TRIES);
    }
}

#[test]
fn the_permission_is_doubted_once_and_only_while_a_call_plays() {
    let step = Duration::from_secs(1);
    let mut watch = SilenceWatch::default();
    // Nobody playing: silence means nothing.
    assert!((0..60).all(|_| !watch.tick(step, false, false)));
    let fired: Vec<usize> = (1..=40).filter(|_| watch.tick(step, true, false)).collect();
    assert_eq!(fired, [SILENT_AFTER.as_secs() as usize]);

    let mut watch = SilenceWatch::default();
    assert!(!watch.tick(step, true, true));
    assert!((0..60).all(|_| !watch.tick(step, true, false)));
}

#[derive(Default)]
struct Fake {
    calls: Arc<Mutex<Vec<&'static str>>>,
    fail: Option<&'static str>,
}

impl Fake {
    fn call(&mut self, name: &'static str) -> Result<(), CaptureError> {
        self.calls.lock().unwrap().push(name);
        if self.fail == Some(name) {
            Err(CaptureError::PermissionDenied)
        } else {
            Ok(())
        }
    }
}

impl TapOps for Fake {
    fn create_tap(&mut self) -> Result<(), CaptureError> {
        self.call("tap")
    }
    fn create_aggregate(&mut self) -> Result<(), CaptureError> {
        self.call("aggregate")
    }
    fn create_io_proc(&mut self) -> Result<(), CaptureError> {
        self.call("proc")
    }
    fn start(&mut self) -> Result<(), CaptureError> {
        self.call("start")
    }
    fn stop(&mut self) {
        let _ = self.call("stop");
    }
    fn destroy_io_proc(&mut self) {
        let _ = self.call("-proc");
    }
    fn destroy_aggregate(&mut self) {
        let _ = self.call("-aggregate");
    }
    fn destroy_tap(&mut self) {
        let _ = self.call("-tap");
    }
}

fn fake(fail: Option<&'static str>) -> (Fake, Arc<Mutex<Vec<&'static str>>>) {
    let calls = Arc::default();
    let fake = Fake {
        calls: Arc::clone(&calls),
        fail,
    };
    (fake, calls)
}

#[test]
fn capture_starts_only_on_start_and_close_undoes_everything_once() {
    let (ops, calls) = fake(None);
    let mut chain = Chain::open(ops).unwrap();
    assert_eq!(*calls.lock().unwrap(), ["tap", "aggregate", "proc"]);
    chain.start().unwrap();
    chain.start().unwrap();
    chain.close();
    chain.close();
    assert_eq!(chain.start(), Err(CaptureError::NoDevice));
    drop(chain);
    assert_eq!(
        *calls.lock().unwrap(),
        [
            "tap",
            "aggregate",
            "proc",
            "start",
            "stop",
            "-proc",
            "-aggregate",
            "-tap"
        ]
    );
}

#[test]
fn dropping_a_chain_that_never_started_destroys_it_without_stopping() {
    let (ops, calls) = fake(None);
    drop(Chain::open(ops).unwrap());
    assert_eq!(
        *calls.lock().unwrap(),
        ["tap", "aggregate", "proc", "-proc", "-aggregate", "-tap"]
    );
}

#[test]
fn a_failed_step_destroys_what_was_made_before_it() {
    let cases: [(&str, &[&str]); 3] = [
        ("tap", &["tap"]),
        ("aggregate", &["tap", "aggregate", "-tap"]),
        ("proc", &["tap", "aggregate", "proc", "-aggregate", "-tap"]),
    ];
    for (fail, expected) in cases {
        let (ops, calls) = fake(Some(fail));
        assert_eq!(Chain::open(ops).err(), Some(CaptureError::PermissionDenied));
        assert_eq!(*calls.lock().unwrap(), expected, "{fail}");
    }
    let (ops, calls) = fake(Some("start"));
    let mut chain = Chain::open(ops).unwrap();
    assert!(chain.start().is_err());
    drop(chain);
    assert_eq!(
        *calls.lock().unwrap(),
        [
            "tap",
            "aggregate",
            "proc",
            "start",
            "-proc",
            "-aggregate",
            "-tap"
        ]
    );
}
