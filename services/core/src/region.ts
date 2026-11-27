// A deployment serves the companies of its own AWS region only (D-093, D-099). A company never
// moves between regions.

export const DEV_REGION = "sa-east-1";

/** Another region's company: 403 `wrong_region`. */
export class WrongRegion extends Error {
  override name = "WrongRegion";
  readonly code = "wrong_region";
  constructor() {
    super("another region's company");
  }
}
