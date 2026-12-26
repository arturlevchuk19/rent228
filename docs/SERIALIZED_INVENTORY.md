# Серийный учёт и транспортные кейсы

## Model

- `equipment_items` remains the catalog/model and planned stock quantity. Existing typed case rows remain here as model records for budget and composition compatibility; **Оборудование → Кейсы** separates them from normal models.
- `inventory_cases` is the physical case register, with independent QR, manufacturer/inventory number, seal and condition.
- `equipment_serial_units` is one physical device per row. Its optional `case_id` is the current actual contents. Default case content/capacity continues to come from `equipment_compositions`; it is not assumed to be actual stock.
- `inventory_scan_bookings` stores physical scan snapshots scoped to event/budget, including actor and return/undo history. Partial unique indexes prohibit the same case or device being actively booked twice. A case scan adds a container and its present units; it never adds the default contents again to a budget.
- Registered units are a subset of the existing quantity, not additional inventory. A migration creates QR identities for already-declared physical case quantities, leaving serial numbers and actual contents empty until audited.

## Workflow

1. Open a physical item in Equipment, open **Серийные номера**, register its actual serial/inventory number. The application generates an immutable QR and permits SVG download.
2. Open **Кейсы**, choose the model, then a physical case. Assign its actual serial number, scan device QR codes into its content, then seal it. Existing default composition, if configured, limits accepted device types and counts. A partial sealed case is supported.
3. In a confirmed event's Specification, choose **QR-комплектация**. Paste the QR or scan with a keyboard/USB scanner. The screen displays model-level planned, packed, remaining, surplus and returned counts, plus the exact QR/serials and contents.
4. 8 HDL planned + a sealed case with 6 devices => 6 packed / 2 remaining. Another case with 4 => 10 packed / 2 surplus. A case itself is a separate physical object (not counted as another HDL).
5. Before shipment undo any erroneous scan. After the existing shipment confirmation scan the same cases/devices to return them. Final return is blocked while physical scans remain open.

QR operations require internet connectivity (the offline outbox must not bypass database locking). Camera scanning, bulk/nonserialized contents and automatic synchronization with existing manual packing checkboxes are not yet implemented. The QR list is additional to the current manual checklist; no commercial price or budget data is modified. Serialized plan counts use the visible physical rows and generated composition links; rows without a catalog identity cannot be reconciled to a QR (they remain in the regular specification).

## Deployment / verification

Apply the new SQL migration in a staging copy first; inspect classified case model quantities before rollout and verify every physical label. Do not invent serials. Run the existing build and typecheck, then `node --experimental-strip-types tests/inventory-qr.test.mjs` (Node 22.6+). Test with two users scanning the same unit, a partial case, surplus, duplicate scans, undo, return, role permissions, and existing manual checklist before merging. Existing bookings prevent deleting their catalog, units and linked budget, preserving history; closing return requires all active scans to be accepted.

No production data or migrations are changed by merely opening this pull request.
