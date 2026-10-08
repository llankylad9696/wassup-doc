**OS-P5 blocked by a schematic scope contradiction.** The exact behavior requires creating `build/tools/lib/p12_delivery_supplier.mjs` and registering its exports in `createP12ProductionServices`, but that module is missing from the schematic’s `Files:` list. The order also says to change only listed files, so adding the required module would fail scope verification.

No files were changed, and I did not run the acceptance commands. Please update the schematic’s `Files:` list to include the supplier module.

OS-P5-READY-TO-SHIP: no