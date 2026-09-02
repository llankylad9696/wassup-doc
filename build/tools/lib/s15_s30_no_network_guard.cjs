"use strict";

// Backward-compatible S15-S30 release-qualification wrapper. That suite historically
// denied every network primitive and asserted this exact typed error. The generic guard
// can already be active under a broader qualification preload, so tighten in-place.
process.env.WASSUP_DOC_NETWORK_GUARD_ALLOW_LOOPBACK = "0";
process.env.WASSUP_DOC_NETWORK_GUARD_ERROR_CODE = "S15_S30_NETWORK_FORBIDDEN";
require("./no_network_guard.cjs").tighten({errorCode: "S15_S30_NETWORK_FORBIDDEN"});
