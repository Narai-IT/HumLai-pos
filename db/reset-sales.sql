/* ─────────────────────────────────────────────────────────────────────────────
   ล้างยอดขายทั้งหมด (ทุกสาขา) — ใช้ตอนจบช่วงทดลองขาย ก่อนเริ่มขายจริง · รันใน SQL Server Management Studio (SSMS)

   ลบ:   บิลขาย (Orders) · รายการในโต๊ะ · ยอดชำระ · กะ/ปิดยอด · บิลค้างจ่าย · คำขออนุมัติชำระ
         คำขอชำระจากหน้าลูกค้าสั่งเอง (QR) · ใบกำกับภาษี · บิลที่ยกเลิก/แก้ไข · บิลที่รอส่งเข้า CRM
         โควตาเมนูเฉพาะสมาชิก · บัตรคิว · งานพิมพ์ที่ค้าง · ตัวนับเลขบิล (บิลถัดไปเริ่ม #001 ใหม่)
         สต็อกที่ถูกตัดจากบิลขาย (ตัดตามสูตร BOM) · บันทึกการทำงาน (ถ้า @clearActivityLog = 1)
   เก็บ: เมนู หมวด โปรโมชั่น ส่วนลด สาขา โต๊ะ เครื่องพิมพ์ ผู้ใช้/พนักงาน ตั้งค่าทั้งหมด
         สต็อก (รับเข้า / WASTE / ปิดยอดเดือน / นับสต็อก / ใบเบิก) · ฝากเหล้า · ข้อมูลผู้ซื้อที่เคยขอใบกำกับภาษี

   วิธีใช้
     1. รันครั้งแรกตามนี้ (@apply = 0) → ดูจำนวนแถวที่จะลบของแต่ละตาราง (ยังไม่ลบอะไร)
     2. ตัวเลขถูกต้อง → เปลี่ยนเป็น @apply = 1 แล้วรันอีกครั้ง
        สคริปต์สำรองฐานข้อมูลทั้งก้อนไว้ก่อน (ไฟล์ .bak ในโฟลเดอร์สำรองของ SQL Server) สำรองไม่สำเร็จ = ไม่ลบ
        ลบทั้งหมดในทรานแซกชันเดียว พังกลางทาง = ย้อนกลับทั้งหมด
     3. ทำตามขั้นตอน "หลังรันเสร็จ" ท้ายไฟล์

   ⚠ รันตอนร้านปิด ปิดกะทุกสาขาแล้ว ไม่มีใครขาย/สั่งอาหารอยู่
   ───────────────────────────────────────────────────────────────────────────── */

DECLARE @apply            BIT = 0;   -- 0 = ดูตัวอย่าง · 1 = ลบจริง
DECLARE @clearActivityLog BIT = 1;   -- 1 = ล้างบันทึกการทำงานด้วย (ส่งครัว/ยกเลิกรายการ/พิมพ์ซ้ำของช่วงทดลอง) · 0 = เก็บไว้

SET NOCOUNT ON;
SET XACT_ABORT ON;

-- ── ตารางที่ล้าง (ไม่มีตารางไหนในฐานข้อมูลนี้ = ข้าม) ──
DECLARE @t TABLE (ord INT IDENTITY(1,1), tbl SYSNAME, label NVARCHAR(200));
INSERT INTO @t (tbl, label) VALUES
  (N'StockOut',         N'สต็อกที่ถูกตัดจากบิลขาย (เฉพาะแถวของบิล ไม่รวม WASTE/ปิดยอด)'),
  (N'Orders',           N'บิลขาย (แถวรายการ)'),
  (N'TableOrders',      N'รายการในโต๊ะ'),
  (N'PaymentSummary',   N'ยอดชำระ'),
  (N'Shifts',           N'กะ / ปิดยอด'),
  (N'OutstandingBills', N'บิลค้างจ่าย'),
  (N'PaymentApprovals', N'คำขออนุมัติชำระ'),
  (N'KioskPayments',    N'คำขอชำระจากหน้าลูกค้าสั่งเอง (QR)'),
  (N'TaxInvoices',      N'ใบกำกับภาษี'),
  (N'BillVoids',        N'บิลที่ยกเลิก'),
  (N'BillEdits',        N'บิลที่แก้ไข'),
  (N'CrmBills',         N'บิลที่รอ/เคยส่งเข้า CRM'),
  (N'MemberMenuUsage',  N'โควตาเมนูเฉพาะสมาชิกที่ใช้ไป'),
  (N'QueueTickets',     N'บัตรคิว'),
  (N'PrintJobs',        N'งานพิมพ์ที่ค้าง/เคยส่ง'),
  (N'BillCounters',     N'ตัวนับเลขบิล (บิลถัดไปเริ่ม #001)'),
  (N'BillReservations', N'เลขบิลที่จองไว้ตอนพิมพ์ใบแจ้งยอด'),
  (N'SlipChecks',       N'ผลตรวจสลิปอัตโนมัติ (EasySlip) และรูปสลิป'),
  (N'SlipRefs',         N'เลขอ้างอิงสลิปที่ใช้ชำระแล้ว'),
  (N'ActivityLog',      N'บันทึกการทำงาน');
IF @clearActivityLog = 0 DELETE FROM @t WHERE tbl = N'ActivityLog';
DELETE FROM @t WHERE OBJECT_ID(N'dbo.' + tbl, 'U') IS NULL;

-- ── นับแถวที่จะลบ ──
DECLARE @c TABLE (ord INT, tbl SYSNAME, label NVARCHAR(200), [rows] BIGINT);
DECLARE @ord INT, @tbl SYSNAME, @label NVARCHAR(200), @n BIGINT, @sqlc NVARCHAR(MAX);
DECLARE cur CURSOR LOCAL FAST_FORWARD FOR SELECT ord, tbl, label FROM @t ORDER BY ord;
OPEN cur; FETCH NEXT FROM cur INTO @ord, @tbl, @label;
WHILE @@FETCH_STATUS = 0
BEGIN
  SET @sqlc = CASE WHEN @tbl = N'StockOut'
    THEN N'SELECT @n = COUNT_BIG(*) FROM dbo.StockOut so WHERE so.orderNumber IN (SELECT o.OrderNumber FROM dbo.Orders o WHERE o.OrderNumber IS NOT NULL)'
    ELSE N'SELECT @n = COUNT_BIG(*) FROM dbo.' + QUOTENAME(@tbl) END;
  EXEC sp_executesql @sqlc, N'@n BIGINT OUTPUT', @n = @n OUTPUT;
  INSERT INTO @c VALUES (@ord, @tbl, @label, @n);
  FETCH NEXT FROM cur INTO @ord, @tbl, @label;
END
CLOSE cur; DEALLOCATE cur;

SELECT label AS [ข้อมูล], tbl AS [ตาราง], [rows] AS [จำนวนแถวที่จะลบ] FROM @c ORDER BY ord;
-- บิลของแต่ละสาขา (ช่วงวันที่) — ไว้ตรวจว่าเป็นบิลช่วงทดลองจริง
IF COL_LENGTH(N'dbo.Orders', N'BranchId') IS NOT NULL
  EXEC sp_executesql N'SELECT ISNULL(BranchId, N''(ไม่ระบุ)'') AS [สาขา], COUNT(DISTINCT OrderNumber) AS [จำนวนบิล],
       MIN(TsLocal) AS [บิลแรก], MAX(TsLocal) AS [บิลล่าสุด], SUM(CASE WHEN ItemDetail LIKE N''↳%'' THEN 0 ELSE ISNULL(Price, 0) END) AS [ยอดรวม (บาท)]
     FROM dbo.Orders GROUP BY BranchId ORDER BY BranchId';

IF @apply = 0
BEGIN
  PRINT N'ยังไม่ได้ลบอะไร — ตรวจตัวเลขในแท็บ Results แล้วเปลี่ยน @apply = 1 รันอีกครั้งเพื่อลบจริง';
  RETURN;
END

IF EXISTS (SELECT 1 FROM sys.tables WHERE name = N'Shifts') AND EXISTS (SELECT 1 FROM dbo.Shifts WHERE [status] = N'open')
  PRINT N'⚠ ยังมีกะที่เปิดอยู่ — กะจะถูกลบไปด้วย เครื่องขายต้องเปิดกะใหม่หลังล้าง';

-- ── สำรองฐานข้อมูลทั้งก้อนก่อนลบ (COPY_ONLY ไม่กระทบรอบสำรองปกติ) ──
DECLARE @db SYSNAME = DB_NAME();
DECLARE @dir NVARCHAR(4000) = CAST(SERVERPROPERTY('InstanceDefaultBackupPath') AS NVARCHAR(4000));
IF @dir IS NULL OR @dir = N''
  EXEC master.dbo.xp_instance_regread N'HKEY_LOCAL_MACHINE', N'Software\Microsoft\MSSQLServer\MSSQLServer', N'BackupDirectory', @dir OUTPUT;
IF @dir IS NULL OR @dir = N''
BEGIN
  RAISERROR(N'หาโฟลเดอร์สำรองของ SQL Server ไม่เจอ — ยังไม่ได้ลบอะไร · สำรองเองใน SSMS (คลิกขวาที่ฐานข้อมูล > Tasks > Back Up…)', 16, 1);
  RETURN;
END
DECLARE @file NVARCHAR(4000) = @dir + N'\' + @db + N'-before-reset-sales-' + FORMAT(SYSDATETIME(), 'yyyyMMdd-HHmmss') + N'.bak';
BEGIN TRY
  BACKUP DATABASE @db TO DISK = @file WITH COPY_ONLY, INIT, CHECKSUM;
  PRINT N'สำรองฐานข้อมูลแล้ว: ' + @file;
END TRY
BEGIN CATCH
  DECLARE @be NVARCHAR(4000) = N'สำรองฐานข้อมูลไม่สำเร็จ — ยังไม่ได้ลบอะไร: ' + ERROR_MESSAGE();
  RAISERROR(@be, 16, 1);
  RETURN;
END CATCH

-- ── ลบจริง (ทรานแซกชันเดียว) ──
BEGIN TRY
  BEGIN TRAN;
  -- สต็อกที่ตัดจากบิลขาย ต้องลบก่อนบิล (จับคู่ด้วยเลขบิล) · WASTE / ADJ-ปิดยอดเดือน ไม่ใช่เลขบิล จึงไม่โดน
  IF EXISTS (SELECT 1 FROM @t WHERE tbl = N'StockOut')
    EXEC sp_executesql N'DELETE so FROM dbo.StockOut so WHERE so.orderNumber IN (SELECT o.OrderNumber FROM dbo.Orders o WHERE o.OrderNumber IS NOT NULL)';
  DECLARE @sqld NVARCHAR(MAX);
  DECLARE cur2 CURSOR LOCAL FAST_FORWARD FOR SELECT tbl FROM @t WHERE tbl <> N'StockOut' ORDER BY ord;
  OPEN cur2; FETCH NEXT FROM cur2 INTO @tbl;
  WHILE @@FETCH_STATUS = 0
  BEGIN
    SET @sqld = N'DELETE FROM dbo.' + QUOTENAME(@tbl);
    EXEC sp_executesql @sqld;
    FETCH NEXT FROM cur2 INTO @tbl;
  END
  CLOSE cur2; DEALLOCATE cur2;
  COMMIT;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK;
  DECLARE @de NVARCHAR(4000) = N'ลบไม่สำเร็จ — ย้อนกลับทั้งหมดแล้ว ข้อมูลยังอยู่ครบ: ' + ERROR_MESSAGE();
  RAISERROR(@de, 16, 1);
  RETURN;
END CATCH

PRINT N'ล้างยอดขายเรียบร้อย — ทำตามขั้นตอน "หลังรันเสร็จ" ท้ายไฟล์';
SELECT N'ล้างแล้ว' AS [ผล], label AS [ข้อมูล], [rows] AS [จำนวนแถวที่ลบ] FROM @c ORDER BY ord;

/* ── หลังรันเสร็จ ──
   1. ที่เครื่องที่ลง Print Server: รัน restart-print-server.bat
      (Print Server จำเลขบิลที่พิมพ์แล้ว รุ่น 1.16.2 ขึ้นไปแยกบิลเลขซ้ำของรอบใหม่ได้เอง · รุ่นเก่ากว่านั้นลบไฟล์ print-auto-state.json ก่อน)
   2. ทุกเครื่องขาย: กดรีเฟรชหน้าเว็บ (Ctrl+F5) แล้วเปิดกะใหม่
   3. ล้างแต้มและประวัติซื้อฝั่งสมาชิก (CRM): ที่เครื่อง CRM ในโฟลเดอร์ server รัน
        npm run db:clear-points            (ดูตัวเลข)
        npm run db:clear-points -- --yes   (ลบจริง)
   4. ข้อมูลเดิมกลับมาได้จากไฟล์ .bak ที่สำรองไว้ (SSMS: คลิกขวา Databases > Restore Database…)
*/
