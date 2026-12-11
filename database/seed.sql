-- The plant's stock items, named as printed in its stock reports, with zero opening stock.
-- Items without a report code get MAT-xxxx codes. Units are a starting point: a unit can be
-- changed in Material Master until the item has its first stock entry.
-- Loaded by `npm run db:init` after the first admin user exists (created_by = that admin).
USE steel_plant;

INSERT INTO materials (code, name, category_id, description, base_unit, min_stock, opening_date, created_by)
SELECT v.code, v.name, c.id, v.note, v.unit, 0, CURDATE(), (SELECT MIN(id) FROM users)
FROM (
  -- 01 Raw materials report groups: MS SCRAP RAW MATERIALS, OTHER RAW MATERIALS, OTHER SCRAP
  SELECT 'MAT-0001' AS code, 'MS SCRAP' AS name, 'MS SCRAP RAW MATERIALS' AS cat, 'MT' AS unit, 'Billet role: main metal charge' AS note UNION ALL
  SELECT 'MAT-0002', 'MS SCRAP - IMPORT', 'MS SCRAP RAW MATERIALS', 'MT', 'Billet role: main metal charge' UNION ALL
  SELECT 'MAT-0003', 'SPONGE IRON LUMPS', 'OTHER RAW MATERIALS', 'MT', 'Billet role: iron source' UNION ALL
  SELECT 'MAT-0004', 'SILICON MANGANESE', 'OTHER RAW MATERIALS', 'KG', 'Billet role: alloy addition' UNION ALL
  SELECT 'MAT-0005', 'ALUMINIUM WASTE AND SCRAP', 'OTHER SCRAP', 'KG', 'Other scrap. Verify: sold, recycled or used?' UNION ALL
  SELECT 'MAT-0006', 'BRASS SCRAP', 'OTHER SCRAP', 'KG', 'Other scrap. Verify: sale or other use? Not a furnace charge material by default' UNION ALL
  SELECT 'MAT-0007', 'COPPER SCRAP', 'OTHER SCRAP', 'KG', 'Other scrap. Verify: sale or other use? Not a furnace charge material by default' UNION ALL
  SELECT 'MAT-0008', 'MILL SCALE', 'OTHER SCRAP', 'MT', 'Other scrap. Verify: recycled into furnace or sold?' UNION ALL
  SELECT 'MAT-0009', 'RUBBER SCRAP', 'OTHER SCRAP', 'KG', 'Other scrap. Verify: disposal or sale? Not a furnace charge material by default' UNION ALL
  SELECT 'MAT-0010', 'S.S. SCRAP', 'OTHER SCRAP', 'KG', 'Other scrap. Verify: sold or used for a specific grade?' UNION ALL
  -- C. Furnace consumables (codes from the FUR stock report; FURC-006 is not in the report)
  SELECT 'FURC-001', 'RADEX', 'Furnace Consumables', 'KG', 'Furnace consumable. Verify exact identity' UNION ALL
  SELECT 'FURC-002', 'RAMMING MASS (NALITOP)', 'Furnace Consumables', 'KG', 'Furnace refractory' UNION ALL
  SELECT 'FURC-003', 'RAMMING MASS (PRIMEX)', 'Furnace Consumables', 'KG', 'Furnace refractory' UNION ALL
  SELECT 'FURC-004', 'ALU. INGOT (NOTCH BAR)', 'Furnace Consumables', 'KG', 'Metal addition. Verify usage' UNION ALL
  SELECT 'FURC-005', 'TAM. TIPS 900 MM', 'Furnace Consumables', 'Nos', 'Consumable. Identify exact use' UNION ALL
  SELECT 'FURC-007', 'HRC FARMA SHEET 3 MM', 'Furnace Consumables', 'KG', 'Store / maintenance. Verify' UNION ALL
  SELECT 'FURC-008', 'SODIUM SILICATE', 'Furnace Consumables', 'KG', 'Process chemical / binder. Verify' UNION ALL
  SELECT 'FURC-009', 'S.S. ANTINA ROD', 'Furnace Consumables', 'Nos', 'Store consumable. Verify' UNION ALL
  -- D. Furnace stores
  SELECT 'FURS-002', 'COIL COAT', 'Furnace Stores', 'KG', 'Store consumable. Verify' UNION ALL
  SELECT 'FURS-003', 'ASBESTRO SHEET 5MM', 'Furnace Stores', 'Nos', 'Sheet / maintenance material. Confirm from the product specification or supplier documents whether it contains asbestos before deciding handling and storage' UNION ALL
  -- E. Laboratory consumable
  SELECT 'LABC-001', 'ARGON CYLINDER', 'Laboratory Consumables', 'Nos', 'Laboratory consumable'
) v JOIN material_categories c ON c.name = v.cat;

-- New items added in the app continue from MAT-0011.
INSERT INTO doc_sequences (prefix, year, next_val) VALUES ('MAT', 0, 10)
  ON DUPLICATE KEY UPDATE next_val = GREATEST(next_val, 10);
