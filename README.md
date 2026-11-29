# FluidCanvas 2026-11-29 release archive

The build context is the 167-file overlay, native WebP encoder source and Dockerfile frozen for the verified local candidate. This archive commit is separate from the working repository HEAD recorded in its receipt.

The cached base alias in the Dockerfile resolved to the baseline digest in candidate-receipt.json at the time of the tested build. Dependency repositories are time-varying. The previously built candidate is identified by its immutable digest and must be tested again if rebuilt.

No production data, runtime environment or credentials are included. A local archive does not authorize any registry push or production deployment.

The v87 build applies `context-v87/` to the exact candidate base recorded in `candidate-v87-receipt.json`. The combined manifest identifies the winning bytes from the parent context and v87 layer. The two image IDs identify the tested candidate and compatible rollback image. This archive is local.
