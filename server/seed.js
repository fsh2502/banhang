import { loadConfigOrExit } from './config.js';
import { openDb } from './db.js';
import { createShop } from './shop.js';
import { createVault } from './vault.js';

const samples = [
  ['Mẫu Notion quản lý chi tiêu', 'Mẫu tài liệu', '🗂️', 49_000, 12],
  ['Bộ 50 slide thuyết trình', 'Mẫu tài liệu', '📊', 79_000, 8],
  ['Ebook: Nhập môn SQL', 'Ebook', '📘', 35_000, 20],
  ['Ebook: Bán hàng online từ số 0', 'Ebook', '📗', 45_000, 0],
  ['License plugin SEO 1 năm', 'Phần mềm', '🔑', 250_000, 5],
  ['Bộ icon 1.000 hình', 'Thiết kế', '🎨', 99_000, 15],
];

const config = loadConfigOrExit();
const vault = createVault(config.dataKey);
const shop = createShop(openDb(config.dbPath, vault), { vault });
if (shop.admin.overview().products.length) {
  console.log('Đã có sản phẩm, không thêm dữ liệu mẫu.');
} else {
  for (const [name, category, icon, price, count] of samples) {
    const { ref } = shop.admin.createProduct(null, {
      name, category, icon, price, description: 'Sản phẩm mẫu. Sửa hoặc ẩn trong mục Quản trị.',
    });
    const lines = Array.from({ length: count }, (_, i) => `MAU-${ref}-${String(i + 1).padStart(3, '0')}`);
    if (count) shop.admin.addStock(null, ref, lines.join('\n'));
  }
  console.log(`Đã thêm ${samples.length} sản phẩm mẫu.`);
}
