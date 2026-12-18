// Giải mã để xem hàng trong kho hoặc hàng đã giao của một đơn. Chỉ đọc, không sửa database.
//   node --env-file=.env server/reveal.js              danh sách sản phẩm
//   node --env-file=.env server/reveal.js PXXXXXX      hàng chưa bán của sản phẩm
//   node --env-file=.env server/reveal.js DHXXXXXXXX   hàng và nội dung bảo hành của đơn
import { DatabaseSync } from 'node:sqlite';
import { loadConfigOrExit } from './config.js';
import { createVault, stockContext, warrantyContext } from './vault.js';

const config = loadConfigOrExit();
const vault = createVault(config.dataKey);
const code = (process.argv[2] || '').trim().toUpperCase();

function open(sealed, context) {
  try {
    return vault.open(sealed, context);
  } catch {
    return '[không giải mã được: DATA_KEY không đúng hoặc dữ liệu bị sửa]';
  }
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

let db;
try {
  db = new DatabaseSync(config.dbPath, { readOnly: true });
} catch {
  fail(`Không mở được ${config.dbPath}. Kiểm tra DB_PATH và quyền đọc file.`);
}

if (!code) {
  const products = db.prepare(`SELECT ref, name, active,
    (SELECT COUNT(*) FROM stock s WHERE s.product_id = p.id AND s.order_id IS NULL) AS stock FROM products p ORDER BY name`).all();
  for (const p of products) console.log(`${p.ref}  còn ${p.stock}  ${p.name}${p.active ? '' : ' (đang ẩn)'}`);
  console.log('\nThêm mã sản phẩm hoặc mã đơn vào cuối lệnh để xem nội dung.');
} else {
  const product = db.prepare('SELECT id, name FROM products WHERE ref = ?').get(code);
  const order = product ? null : db.prepare('SELECT * FROM orders WHERE code = ?').get(code);
  if (!product && !order) fail(`Không có sản phẩm hay đơn hàng nào mang mã ${code}.`);

  const rows = product
    ? db.prepare('SELECT content FROM stock WHERE product_id = ? AND order_id IS NULL ORDER BY id').all(product.id)
    : db.prepare('SELECT content FROM stock WHERE order_id = ? ORDER BY id').all(order.id);
  console.log(product ? `${product.name}: ${rows.length} chưa bán` : `${order.product_name} × ${order.qty} (${order.status})`);
  for (const { content } of rows) {
    console.log(content === '' ? '[đã xóa vì quá hạn lưu]' : open(content, stockContext(product?.id ?? order.product_id)));
  }
  if (order?.warranty_message) console.log(`\nKhách báo lỗi: ${open(order.warranty_message, warrantyContext(order.code))}`);
  if (order?.warranty_reply) console.log(`Shop trả lời: ${open(order.warranty_reply, warrantyContext(order.code))}`);
}
db.close();
