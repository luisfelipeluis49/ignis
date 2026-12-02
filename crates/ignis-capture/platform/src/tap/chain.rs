use crate::CaptureError;

/// The output device to tap: `None` for what is played to any device. A chosen device that is
/// gone is refused, never widened to everything.
pub(crate) fn chosen_device<T>(
    wanted: Option<&str>,
    find: impl FnOnce(&str) -> Option<T>,
) -> Result<Option<T>, CaptureError> {
    wanted
        .map(|uid| find(uid).ok_or(CaptureError::NoDevice))
        .transpose()
}

/// Failures in a row to exclude this process before the system audio is given up.
pub(super) const EXCLUDE_TRIES: u32 = 10;

/// Keeps this process out of the tap whenever it becomes a Core Audio process object, which may
/// be after the tap is made.
pub(crate) struct OwnExclusion {
    excluded: Option<u32>,
    failures: u32,
}

impl OwnExclusion {
    /// `excluded`: the process object the tap was made without, if there was one.
    pub(crate) fn new(excluded: Option<u32>) -> Self {
        Self {
            excluded,
            failures: 0,
        }
    }

    /// `own`: this process's object now; `exclude` changes the tap and says whether it did.
    /// False once the tap cannot be trusted to leave Ignis out.
    pub(crate) fn keep(&mut self, own: Option<u32>, exclude: impl FnOnce(u32) -> bool) -> bool {
        match own {
            Some(own) if self.excluded != Some(own) => {
                if exclude(own) {
                    self.excluded = Some(own);
                    self.failures = 0;
                } else {
                    self.failures = self.failures.saturating_add(1);
                }
            }
            _ => self.failures = 0,
        }
        self.failures < EXCLUDE_TRIES
    }
}

/// The Core Audio calls behind one tap. Each `destroy_*` and `stop` is called only for what was
/// made or started, and cannot be retried: an error there is ignored.
pub(crate) trait TapOps {
    /// The private process tap.
    fn create_tap(&mut self) -> Result<(), CaptureError>;
    /// The private aggregate device that has the tap, and nothing else, as its input.
    fn create_aggregate(&mut self) -> Result<(), CaptureError>;
    /// Registers the audio callback. Nothing is captured yet.
    fn create_io_proc(&mut self) -> Result<(), CaptureError>;
    fn start(&mut self) -> Result<(), CaptureError>;
    fn stop(&mut self);
    fn destroy_io_proc(&mut self);
    fn destroy_aggregate(&mut self);
    fn destroy_tap(&mut self);
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Stage {
    Nothing,
    Tap,
    Aggregate,
    IoProc,
    Running,
}

/// A tap and what hangs from it. `close`, a failed `open` and dropping all undo exactly what was
/// done, newest first.
pub(crate) struct Chain<O: TapOps> {
    ops: O,
    stage: Stage,
}

impl<O: TapOps> Chain<O> {
    pub(crate) fn open(ops: O) -> Result<Self, CaptureError> {
        let mut chain = Self {
            ops,
            stage: Stage::Nothing,
        };
        // An early return drops the chain, which destroys what was already made.
        chain.ops.create_tap()?;
        chain.stage = Stage::Tap;
        chain.ops.create_aggregate()?;
        chain.stage = Stage::Aggregate;
        chain.ops.create_io_proc()?;
        chain.stage = Stage::IoProc;
        Ok(chain)
    }

    pub(crate) fn ops(&self) -> &O {
        &self.ops
    }

    pub(crate) fn start(&mut self) -> Result<(), CaptureError> {
        match self.stage {
            Stage::Running => Ok(()),
            Stage::IoProc => {
                self.ops.start()?;
                self.stage = Stage::Running;
                Ok(())
            }
            _ => Err(CaptureError::NoDevice),
        }
    }

    pub(crate) fn close(&mut self) {
        let stage = std::mem::replace(&mut self.stage, Stage::Nothing);
        if stage >= Stage::Running {
            self.ops.stop();
        }
        if stage >= Stage::IoProc {
            self.ops.destroy_io_proc();
        }
        if stage >= Stage::Aggregate {
            self.ops.destroy_aggregate();
        }
        if stage >= Stage::Tap {
            self.ops.destroy_tap();
        }
    }
}

impl<O: TapOps> Drop for Chain<O> {
    fn drop(&mut self) {
        self.close();
    }
}
