# Shop bán hàng số trên Telegram

**Cửa hàng tự động bán key, tài khoản, link, tài liệu… ngay trong Telegram và trên web.** Khách trả bằng ví hoặc chuyển khoản VietQR, hàng được giao tự động ngay khi tiền về. Bạn không phải trực máy, không phải đối soát tay.

- Chạy được cả trong **Telegram Mini App**, **bot chat** và **trình duyệt web**.
- **Tự nhận tiền chuyển khoản** qua SePay, kể cả khi khách chuyển thừa, thiếu hay chuyển muộn.
- **Kho hàng được mã hóa**, sao lưu tự động mỗi 6 giờ và gửi bản sao lưu về Telegram của quản trị viên.
- Một máy chủ nhỏ là đủ chạy: Node.js và SQLite, không cần cài database riêng.

---

## Mục lục

- [Tính năng](#tính-năng)
- [Yêu cầu](#yêu-cầu)
- [Chạy thử trên máy](#chạy-thử-trên-máy)
- [Triển khai lên máy chủ](#triển-khai-lên-máy-chủ)
- [Cài trên aaPanel](#cài-trên-aapanel)
- [Cấu hình](#cấu-hình)
- [Hướng dẫn vận hành](#hướng-dẫn-vận-hành)
- [Quy tắc xử lý tiền](#quy-tắc-xử-lý-tiền)
- [Bảo mật](#bảo-mật)
- [Sao lưu và khôi phục](#sao-lưu-và-khôi-phục)
- [Dành cho lập trình viên](#dành-cho-lập-trình-viên)
- [Giấy phép](#giấy-phép)

---

## Tính năng

### Bán hàng
- **Giao hàng tự động** ngay khi tiền về. Khách xem hàng trên trang đơn, có nút chép tất cả.
- **Hai cách bán cho từng sản phẩm:**
  - *Theo số lượng:* khách chọn số lượng, shop lấy hàng theo thứ tự trong kho.
  - *Khách tự chọn từng món:* mỗi món một giá riêng, có ô tìm kiếm, nút lọc nhanh, lọc theo giá và sắp xếp. Hợp với hàng mỗi món một khác, như tài khoản theo năm tạo hay theo số người theo dõi.
- **Mã giảm giá:** giảm theo % (có thể đặt mức giảm tối đa) hoặc số tiền cố định. Tùy chọn đơn tối thiểu, chỉ áp dụng cho một sản phẩm, tổng số lượt, số lượt mỗi khách, ngày hết hạn.
- **Bảo hành:** khách gửi yêu cầu ngay trên đơn, quản trị trả lời hoặc hoàn tiền vào ví.
- Trang chủ hiện **đơn vừa bán**, tên khách được che bớt.

### Thanh toán
- **Ví trong shop:** khách nạp tiền một lần rồi mua nhiều lần, không phải chờ chuyển khoản.
- **VietQR:** mỗi đơn có mã QR riêng, đúng số tiền và nội dung. Khách quét bằng app ngân hàng là xong.
- **Tự nhận tiền qua webhook SePay.** Mỗi giao dịch ngân hàng chỉ được tính một lần.
- Đơn chuyển khoản **giữ hàng 15 phút**, hết hạn thì hàng tự trả về kho.

### Telegram
- **Mini App** mở ngay trong Telegram, khách không phải đăng ký.
- **Bot có menu:** Sản phẩm, Đơn hàng, Nạp tiền (gửi mã QR ngay trong chat), Cá nhân, Liên hệ admin, cùng các lệnh `/sanpham`, `/naptien`, `/donhang`, `/sodu`, `/login`.
- **Bot nhắn khách** khi đơn hoàn tất, ví được cộng tiền, được hoàn tiền, được trả lời bảo hành hoặc được shop điều chỉnh số dư.
- **Bot nhắn quản trị** khi có đơn mới, sắp hết hàng, có yêu cầu bảo hành, có tiền về không khớp đơn nào, và khi một quản trị viên hoàn tiền, ghi nhận tiền tay hay sửa số dư khách.

### Trang web
- Khách **đăng ký bằng tên đăng nhập và mật khẩu**, hoặc đăng nhập bằng link do bot gửi.
- Liên kết tài khoản web với Telegram để dùng chung ví và đơn hàng.
- Giao diện sáng và tối, dùng tốt trên điện thoại.

### Quản trị
- **Thống kê:** doanh thu, số đơn, trung bình mỗi đơn, tiền đã giảm bằng mã, kèm mức tăng giảm so với kỳ trước. Biểu đồ doanh thu theo ngày (7, 30 hoặc 90 ngày), sản phẩm bán chạy, mã giảm giá dùng nhiều.
- **Sản phẩm và kho:** thêm, sửa, ẩn, xóa sản phẩm. Nhập hàng hàng loạt. Xem, tìm, sửa, xóa từng món. Báo khi sắp hết hàng.
- **Đơn hàng:** xem mọi đơn, hoàn tiền một phần hoặc toàn bộ vào ví, trả lời bảo hành.
- **Khách hàng:** tìm theo tên, @username, ID, mã đơn, mã nạp. Xem lịch sử ví, **chỉnh số dư** (khách được báo ngay qua Telegram), khóa hoặc mở khóa, tạo link đặt lại mật khẩu.
- **Tiền vào:** xem mọi giao dịch ngân hàng, ghi nhận tay những khoản khách ghi sai nội dung.
- **Nhật ký:** ghi lại mọi thao tác của quản trị viên.

### An toàn dữ liệu
- Nội dung hàng, bảo hành và mật khẩu khách được **mã hóa AES-256-GCM**.
- **Tự sao lưu mỗi 6 giờ**, có mã hóa, và **gửi bản sao lưu về Telegram** của quản trị viên.
- Có hướng dẫn **chuyển sang máy chủ mới** từng bước khi máy cũ sập.

---

## Yêu cầu

| Thành phần | Ghi chú |
|---|---|
| Node.js **22.13 trở lên** | Database dùng SQLite có sẵn trong Node, không cài thêm gì |
| Máy chủ Linux (VPS) | 1 CPU và 1 GB RAM là đủ cho một shop nhỏ |
| Tên miền có HTTPS | Telegram bắt buộc HTTPS cho Mini App |
| Bot Telegram | Tạo miễn phí với [@BotFather](https://t.me/BotFather) |
| Tài khoản [SePay](https://sepay.vn) | Để tự nhận tiền chuyển khoản. Không có thì xác nhận tiền bằng tay |

---

## Chạy thử trên máy

```bash
npm install
npm run build
cp .env.example .env
npm run keygen   # in ra DATA_KEY và SEPAY_API_KEY: chép vào .env
                 # rồi đặt DEV_LOGIN=1 trong .env
npm run seed     # thêm sản phẩm mẫu (chỉ chạy khi kho còn trống)
npm start
```

Mở http://localhost:3000, vào **Tài khoản → Đăng nhập thử**. Tài khoản thử có quyền quản trị.

Để giả lập tiền về: tạo một đơn hoặc mã nạp, rồi vào **Quản trị → Tiền vào → Ghi nhận tiền bằng tay** và nhập mã đó.

> Với `DEV_LOGIN=1`, ai mở được trang cũng vào được quyền quản trị, nên chỉ dùng trên máy của bạn. Shop tự từ chối khởi động nếu chế độ này bật cùng địa chỉ https hoặc `NODE_ENV=production`.

---

## Triển khai lên máy chủ

### 1. Tạo bot Telegram
1. Nhắn [@BotFather](https://t.me/BotFather) lệnh `/newbot`, lấy **token** và **username** của bot.
2. Dùng lệnh `/setmenubutton` để gắn địa chỉ shop (`https://ten-mien-cua-ban.com`) vào nút menu.
3. Lấy **Telegram ID** của bạn (ví dụ nhắn [@userinfobot](https://t.me/userinfobot)) để điền `ADMIN_IDS`.

### 2. Cài shop lên VPS
Trên máy của bạn, đóng gói bằng `npm run package`, rồi chép `shop-deploy.tar.gz` lên VPS:

```bash
mkdir -p /opt/shop && cd /opt/shop
tar -xzf shop-deploy.tar.gz
npm ci --omit=dev
cp .env.example .env
```

### 3. Điền `.env`
Xem bảng [Cấu hình](#cấu-hình). Tối thiểu cần `PUBLIC_URL`, `BOT_TOKEN`, `BOT_USERNAME`, `ADMIN_IDS`, `DATA_KEY` và `DEV_LOGIN=0`. Nhận chuyển khoản thì thêm thông tin ngân hàng và `SEPAY_API_KEY`.

> **Cất ngay một bản `.env` ra ngoài VPS**, ví dụ trong trình quản lý mật khẩu. Mất `DATA_KEY` là mất toàn bộ hàng trong kho, kể cả khi còn bản sao lưu.

### 4. Cho shop tự chạy
Tạo file `/etc/systemd/system/shop.service`:

```ini
[Unit]
Description=Shop
After=network.target

[Service]
WorkingDirectory=/opt/shop
Environment=NODE_ENV=production
ExecStart=/usr/bin/npm start
Restart=always

[Install]
WantedBy=multi-user.target
```

```bash
systemctl enable --now shop
journalctl -u shop -f   # xem nhật ký
```

Mỗi file dữ liệu và mỗi bot chỉ được chạy **một** tiến trình.

### 5. HTTPS
Cài [Caddy](https://caddyserver.com), rồi điền `/etc/caddy/Caddyfile`:

```
ten-mien-cua-ban.com {
    reverse_proxy 127.0.0.1:3000
}
```

Caddy tự xin chứng chỉ HTTPS. Nếu có Cloudflare đứng trước Caddy thì đặt `TRUST_PROXY=2`.

### 6. Kết nối SePay
Trong SePay, liên kết tài khoản ngân hàng rồi tạo webhook:

| Mục | Giá trị |
|---|---|
| URL | `https://ten-mien-cua-ban.com/api/webhooks/sepay` |
| Sự kiện | Có tiền vào |
| Chứng thực | API Key, trùng với `SEPAY_API_KEY` |

### 7. Trước khi mở bán
- Điền **Quản trị → Chính sách** (bảo hành, hoàn tiền, liên hệ).
- Mỗi quản trị viên bấm **Start** với bot một lần để nhận thông báo.
- Bật **xác minh 2 bước** cho Telegram của mọi quản trị viên.
- **Mua thử một đơn nhỏ bằng tiền thật.**
- **Thử khôi phục một bản sao lưu** (xem [Sao lưu và khôi phục](#sao-lưu-và-khôi-phục)).

---

## Cài trên aaPanel

Phần này thay cho bước 2 đến bước 5 ở trên, dành cho VPS đã cài [aaPanel](https://www.aapanel.com) (có sẵn Nginx). Bước tạo bot (1), kết nối SePay (6) và kiểm tra trước khi mở bán (7) vẫn làm như trên. Tên các mục lấy theo aaPanel 7 bản tiếng Anh, bản khác có thể lệch một chút.

### 1. Cài Node.js 22
Vào **Website → Node project**, bấm **Node version manager**:
1. Cài bản **v22** (từ 22.13 trở lên) hoặc mới hơn.
2. Ở **Command line ver**, chọn đúng bản vừa cài. Thiếu bước này thì Terminal báo `node: command not found`.

### 2. Tải shop lên
1. Vào **Files**, tạo thư mục `/www/wwwroot/shop`, tải `shop-deploy.tar.gz` lên rồi giải nén ngay tại đó.
2. Mở **Terminal** (đăng nhập lại Terminal nếu vừa đổi Command line ver) và chạy:

```bash
cd /www/wwwroot/shop
npm ci --omit=dev
cp .env.example .env
npm run keygen      # chép hai khóa in ra vào .env
```

### 3. Điền `.env`
Mở `/www/wwwroot/shop/.env` bằng **Files** và điền theo bảng [Cấu hình](#cấu-hình). Riêng trên aaPanel:

```ini
NODE_ENV=production   # aaPanel không có ô biến môi trường, nên đặt luôn ở đây
PORT=3000             # đổi nếu cổng 3000 đã có dự án khác dùng
HOST=127.0.0.1
DEV_LOGIN=0
TRUST_PROXY=loopback  # có Cloudflare phía trước thì đặt 2
```

Sau đó giao thư mục cho tài khoản `www` (tài khoản sẽ chạy shop) và khóa file `.env` lại:

```bash
chown -R www:www /www/wwwroot/shop
chmod 600 /www/wwwroot/shop/.env
```

> Như mọi nơi khác, **cất ngay một bản `.env` ra ngoài VPS**.

### 4. Tạo dự án Node
**Website → Node project → Add Project → Default Project**:

| Ô | Điền |
|---|---|
| Path | `/www/wwwroot/shop` |
| Project Name | `shop` |
| Run User | `www` |
| Node.js runtime | Bản v22 vừa cài |
| Pkg Manager | `npm` |
| Install dependencies | Bỏ chọn (đã cài ở bước 2) |
| Start command | Chọn script **`start`** trong package.json |
| Project Port | `3000` (trùng `PORT` trong `.env`) |
| More settings → Domain | `ten-mien-cua-ban.com` |

Không dùng **PM2 Project** với **Cluster** lớn hơn 1: shop chỉ được chạy **một** tiến trình, chạy nhiều tiến trình thì một khoản tiền có thể bị xử lý hai lần.

### 5. Tên miền và HTTPS
Mở cài đặt dự án `shop`:
1. Ở **Domain Manager**, kiểm tra đã có tên miền.
2. Bật **Mapping**: aaPanel tạo một website Nginx chuyển tiếp tên miền về cổng 3000.
3. Ở tab **SSL**, xin chứng chỉ **Let's Encrypt** rồi bật **Force HTTPS**.

Mở `https://ten-mien-cua-ban.com` để kiểm tra. Báo **502 Bad Gateway** nghĩa là shop chưa chạy hoặc sai cổng: xem tab **Project log**.

### 6. Tường lửa
Trong **Security**, **không mở cổng 3000** ra ngoài. Khách vào qua cổng 443 của Nginx, chỉ cần mở 80 và 443.

### Vận hành trên aaPanel
- **Khởi động lại, xem lỗi:** cài đặt dự án → **Service status** và **Project log**.
- **Cập nhật phiên bản mới:** giải nén gói mới đè lên `/www/wwwroot/shop`, chạy lại `npm ci --omit=dev` và `chown -R www:www /www/wwwroot/shop`, rồi khởi động lại dự án. Gói không chứa `.env` và `data/` nên dữ liệu giữ nguyên. Nên bấm **Gửi bản mới nhất qua Telegram ngay** trước khi cập nhật.
- **Nhập kho rất lớn báo lỗi 413:** tăng `client_max_body_size` của Nginx lên ít nhất `10m` (aaPanel thường đặt sẵn `50m`).
- **Sau khi nâng cấp aaPanel**, mở lại cài đặt dự án xem Start command còn là `start` không: đã có người dùng báo aaPanel tự đặt lại ô này. Nếu dự án Node của aaPanel chạy không ổn định, có thể chạy shop bằng systemd như [bước 4](#4-cho-shop-tự-chạy) (đổi `WorkingDirectory` thành `/www/wwwroot/shop`, thêm `User=www`), rồi tạo một website thường trong aaPanel với **Reverse proxy** tới `http://127.0.0.1:3000`.

> ⚠️ **Sao lưu của aaPanel:** nút **Backup** ở danh sách dự án và tác vụ **Cron → Backup Site/Directory** sẽ nén cả thư mục shop, **gồm cả `.env` lẫn database**. Ai có file đó là đọc được toàn bộ hàng trong kho. Nếu muốn aaPanel đẩy bản sao lưu lên Google Drive, S3…, chỉ chọn thư mục `/www/wwwroot/shop/data/backups` (đã mã hóa), không chọn cả thư mục shop. Không sao chép trực tiếp `shop.db` lúc shop đang chạy: file có thể bị hỏng giữa chừng.

**Chuyển sang VPS aaPanel mới:** làm bước 1 đến bước 3 ở trên với `.env` cũ, rồi khôi phục database theo [hướng dẫn chuyển máy chủ](#chuyển-sang-máy-chủ-mới-khi-máy-cũ-sập) trước khi tạo dự án ở bước 4. Sau khi khôi phục, chạy lại `chown -R www:www /www/wwwroot/shop`.

---

## Cấu hình

Mọi cấu hình nằm trong file `.env`, có mẫu sẵn ở [`.env.example`](.env.example). Nếu cấu hình không an toàn, shop từ chối khởi động và ghi rõ lý do.

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `SHOP_NAME` | `Shop` | Tên shop hiện trên web và trong bot |
| `PUBLIC_URL` | `http://localhost:3000` | Địa chỉ công khai, **bắt buộc https** khi chạy thật |
| `PORT` / `HOST` | `3000` / `127.0.0.1` | Cổng và địa chỉ shop lắng nghe, để proxy đứng trước |
| `DB_PATH` | `data/shop.db` | File database |
| `BOT_TOKEN`, `BOT_USERNAME` | | Lấy từ @BotFather |
| `ADMIN_IDS` | | Telegram ID của quản trị viên, cách nhau bằng dấu phẩy |
| `BANK_BIN`, `BANK_NAME`, `BANK_ACCOUNT`, `BANK_HOLDER` | | Tài khoản nhận tiền. `BANK_BIN` là mã BIN 6 số của ngân hàng. Bỏ trống thì tắt chuyển khoản |
| `SEPAY_API_KEY` | | Khóa chứng thực webhook SePay, tối thiểu 32 ký tự (`npm run keygen`) |
| `DATA_KEY` | | **Khóa mã hóa kho.** Tạo bằng `npm run keygen`. Không bao giờ đổi khi kho đã có hàng |
| `RETENTION_DAYS` | `30` | Số ngày giữ nội dung hàng đã giao rồi xóa hẳn. `0` = không xóa |
| `BACKUP_DIR` | `data/backups` | Thư mục sao lưu. Nên trỏ tới ổ khác hoặc thư mục tự đồng bộ ra ngoài |
| `BACKUP_HOURS` | `6` | Bao nhiêu giờ sao lưu một lần (1, 2, 3, 4, 6, 8, 12 hoặc 24), theo giờ Việt Nam |
| `BACKUP_KEEP` | `7` | Số **ngày** giữ bản sao lưu. `0` = tắt sao lưu |
| `TELEGRAM_BACKUP` | `both` | Gửi bản sao lưu cho quản trị: `both` (bản mã hóa và bản giải mã), `encrypted` hoặc `off` |
| `TRUST_PROXY` | `loopback` | Số lớp proxy trước shop, để nhận đúng IP khách. Có thêm Cloudflare thì đặt `2` |
| `DEV_LOGIN` | `0` | `1` = cho đăng nhập thử không cần Telegram. **Chỉ dùng trên máy của bạn** |
| `NODE_ENV` | | Đặt `production` khi chạy thật |

---

## Hướng dẫn vận hành

### Sản phẩm và kho
- **Nhập hàng:** Quản trị → Sản phẩm → Kho hàng. Mỗi dòng là một món.
- **Sản phẩm cho khách tự chọn từng món:** bật trong phần Sửa sản phẩm. Mỗi dòng có dạng `nội dung|…|thông tin tìm kiếm|giá`; giá viết được `50000`, `50.000` hoặc `50k`. Thông tin tìm kiếm và giá hiện công khai cho khách. Khách mua xong nhận cả dòng, trừ phần giá. Sai một dòng thì không dòng nào được nhập.
- **Món đã bán hoặc đang giữ cho một đơn** chỉ xem được, không sửa hay xóa được.
- **Báo sắp hết hàng:** bot nhắn quản trị khi kho xuống tới ngưỡng (mặc định 3, sửa ở từng sản phẩm) và khi bán hết.
- **Xóa sản phẩm:** nút nằm cuối phần Sửa. Hàng chưa bán bị xóa theo, đơn cũ của khách giữ nguyên.

### Đơn hàng và tiền
- **Hoàn tiền:** Quản trị → Đơn hàng → Hoàn tiền. Tiền vào ví khách trong shop, không tự chuyển về ngân hàng.
- **Tiền về không khớp đơn nào** (khách ghi sai nội dung): bot báo quản trị. Vào Quản trị → Tiền vào để ghi nhận tay đúng mã đơn hoặc mã nạp.
- **Chỉnh số dư ví:** Quản trị → Khách hàng → mở khách → Chỉnh số dư ví. Nhập số dư mới và lý do (khách thấy lý do). Khách có Telegram nhận tin nhắn ngay, mọi quản trị viên cũng được báo. Nếu đúng lúc đó tiền vừa về hoặc khách vừa mua, shop từ chối lưu để không xóa mất khoản tiền đó.

### Mã giảm giá
- Vào Quản trị → Mã giảm giá → Tạo mã. Trang tính sẵn ví dụ, như "đơn 100.000đ được giảm 15.000đ".
- Mã đã tạo chỉ **bật hoặc tắt** được, không sửa điều kiện, để đơn cũ luôn đối chiếu đúng.
- Khách luôn trả **ít nhất 1.000đ** mỗi đơn. Đơn chờ chuyển khoản giữ một lượt dùng mã. Đơn hủy hoặc hết hạn thì trả lại lượt.
- Nên giữ tùy chọn **"Chỉ khách đăng nhập bằng Telegram"**. Tài khoản web tạo được hàng loạt, nên giới hạn "mỗi khách một lần" không chặn được người dùng nhiều tài khoản.
- Mỗi khách chỉ được thử mã 20 lần trong 10 phút. Mã gửi riêng cho ít người thì dùng nút **Tạo mã ngẫu nhiên** để khó đoán.

### Thống kê
Quản trị → Thống kê. Doanh thu là **tiền khách thật sự trả**: đã trừ mã giảm giá và phần hoàn tiền, tính theo ngày trả tiền theo giờ Việt Nam. Rê chuột hoặc chạm vào một cột để xem chi tiết ngày đó. Bấm "Xem số liệu từng ngày" để xem dạng bảng.

### Khách hàng
- **Tài khoản web chưa liên kết Telegram** chỉ mua được bằng ví, vì loại tài khoản này tạo được hàng loạt và có thể bị dùng để giữ hết hàng. Bot không nhắn được cho họ.
- **Liên kết Telegram** gộp hẳn tài khoản web vào tài khoản Telegram: ví, đơn và lịch sử dùng chung, không tách lại được.
- **Khách quên mật khẩu:** đã liên kết thì tự lấy link qua bot. Chưa liên kết thì quản trị xác minh khách rồi tạo link ở Quản trị → Khách hàng.
- **Khóa khách:** khách bị khóa không dùng được web, Mini App lẫn bot. Ví và đơn giữ nguyên, tiền về vẫn được cộng.
- Link tiện gửi khách: `/?signin=1` mở thẳng trang đăng nhập, `/?go=register` mở trang đăng ký.

---

## Quy tắc xử lý tiền

| Tình huống | Kết quả |
|---|---|
| Chuyển đủ, đúng mã đơn | Giao hàng ngay |
| Chuyển thừa | Giao hàng, phần dư vào ví |
| Chuyển thiếu | Tiền vào ví, đơn vẫn chờ |
| Đơn đã hủy hoặc quá 15 phút | Tiền vào ví |
| Không có mã hợp lệ | Lưu lại và báo quản trị xử lý tay |

- Mỗi giao dịch ngân hàng chỉ được tính một lần. Mọi thay đổi số dư đều có một dòng trong sổ cái.
- Đơn chuyển khoản tối đa 5 sản phẩm, và mỗi khách chỉ có một đơn chờ chuyển khoản cùng lúc. Khách bỏ 3 đơn trong 24 giờ thì chỉ mua được bằng ví.
- Nạp ví tối thiểu 10.000đ.

---

## Bảo mật

- **Được mã hóa AES-256-GCM:** nội dung hàng trong kho, nội dung bảo hành, mật khẩu khách (băm bằng scrypt rồi mới mã hóa). **Không mã hóa:** tên khách, số dư, đơn hàng, nội dung chuyển khoản.
- **`DATA_KEY` là chìa khóa kho.** Cất riêng, tách khỏi bản sao lưu: ai có cả hai thì đọc được tất cả.
- **Quyền quản trị chỉ có khi đăng nhập bằng Telegram** với ID nằm trong `ADMIN_IDS`. Đăng nhập bằng mật khẩu không bao giờ mở được mục Quản trị.
- Các thao tác nhạy cảm (hoàn tiền, sửa số dư, ghi nhận tiền tay, tạo link đặt lại mật khẩu) đều **được báo cho mọi quản trị viên** qua bot, để phát hiện ngay nếu một tài khoản quản trị bị chiếm.
- Nội dung hàng đã giao bị **xóa hẳn** sau `RETENTION_DAYS` ngày, tính từ lúc mua hoặc từ lần trả lời bảo hành cuối.
- **Giới hạn tần suất** đăng nhập, đăng ký, nạp tiền, thử mã giảm giá; nhập sai mật khẩu nhiều lần thì bị chặn tạm. Để chặn đúng người, `TRUST_PROXY` phải khớp với số lớp proxy.
- Webhook SePay được chứng thực bằng khóa riêng. Dữ liệu từ Mini App được kiểm tra chữ ký bằng token bot.

---

## Sao lưu và khôi phục

### Sao lưu tự động
- Shop tự sao lưu **mỗi 6 giờ**, vào 0h, 6h, 12h và 18h giờ Việt Nam. Bản sao lưu được nén, mã hóa bằng `DATA_KEY` và giữ trong 7 ngày.
- Tên file có ngày và giờ, ví dụ `shop-2026-12-18-06h.db.enc`.
- Nếu máy chủ sập, dữ liệu mất tối đa khoảng 6 giờ.

> **Bản sao lưu nằm cùng ổ đĩa sẽ mất theo khi ổ hỏng.** Hãy trỏ `BACKUP_DIR` tới ổ khác, hoặc dựa vào bản gửi qua Telegram bên dưới.

### Gửi bản sao lưu về Telegram
Sau mỗi lần sao lưu, bot gửi cho mọi quản trị viên trong `ADMIN_IDS`:

| File | Dùng để |
|---|---|
| 🔒 `shop-…-06h.db.enc` | **Khôi phục shop.** Cần đúng `DATA_KEY` |
| 🔓 `shop-…-06h-giai-ma.db` | **Xem dữ liệu** bằng phần mềm đọc SQLite, ví dụ [DB Browser for SQLite](https://sqlitebrowser.org). Đọc được toàn bộ, kể cả hàng trong kho. Bảng `xem_kho_hang` liệt kê sẵn từng món |

- **Bản giải mã không được lưu lại trên máy chủ.** Nó chỉ đi qua một file tạm trên ổ RAM (`/dev/shm`) mà chỉ tài khoản chạy shop đọc được. Đọc xong, file bị ghi đè bằng số 0 rồi xóa ngay, kể cả khi có lỗi.
- Bản giải mã chỉ để xem: shop từ chối dùng nó làm database.
- ⚠️ **Ai vào được Telegram của quản trị viên là lấy được hết hàng trong kho.** Hãy bật xác minh 2 bước, tải file về rồi xóa tin nhắn, và **không bao giờ gửi `DATA_KEY` vào cùng đoạn chat**. Nếu không cần bản giải mã, đặt `TELEGRAM_BACKUP=encrypted`.
- Nếu gửi lỗi (mất mạng, quản trị chưa bấm Start với bot), shop thử lại mỗi giờ. Muốn gửi ngay thì vào **Quản trị → Nhật ký → Gửi bản mới nhất qua Telegram ngay**. Telegram chỉ nhận file tới 50 MB.

### Khôi phục

```bash
npm run restore -- data/backups/shop-2026-12-18-18h.db.enc
```

Lệnh này chỉ giải mã ra một file mới, `data/khoi-phuc.db`, không đụng tới database đang dùng, rồi in hướng dẫn thay thế. Nếu báo "DATA_KEY không đúng" thì bạn đang dùng sai khóa.

### Chuyển sang máy chủ mới khi máy cũ sập

**Cần có sẵn từ trước.** Thiếu một trong ba thứ này thì không khôi phục được:

| Cần có | Lấy ở đâu | Mất thì sao |
|---|---|---|
| File `.env`, nhất là `DATA_KEY` | Bản bạn đã cất ngoài VPS (trình quản lý mật khẩu, USB) | **Mất hẳn hàng trong kho** |
| Bản sao lưu `.db.enc` | Tin nhắn bot gửi trên Telegram, hoặc `BACKUP_DIR` | Mất toàn bộ đơn, ví, kho |
| Gói `shop-deploy.tar.gz` | Máy của bạn (`npm run package`) | Tạo lại được từ mã nguồn |

**Các bước:**

1. Cài shop lên VPS mới như [bước 2](#2-cài-shop-lên-vps), rồi chép file `.env` cũ vào. **`DATA_KEY` phải giữ nguyên.**
2. Khôi phục database từ bản `.enc` mới nhất:
   ```bash
   mkdir -p data
   npm run restore -- shop-2026-12-18-18h.db.enc
   mv data/khoi-phuc.db data/shop.db
   ```
3. Cài systemd và Caddy như [bước 4](#4-cho-shop-tự-chạy) và [bước 5](#5-https).
4. Trỏ tên miền (bản ghi A) sang IP mới. Giữ nguyên tên miền thì không phải sửa webhook SePay và nút menu của bot.
5. **Tắt hẳn máy chủ cũ** nếu nó còn chạy. Hai máy cùng chạy thì hai bot tranh nhau tin nhắn, và một khoản tiền có thể bị xử lý ở cả hai nơi.

**Sau khi chạy lại,** kiểm tra khoảng thời gian từ bản sao lưu cuối tới lúc sập:

- **Hàng đã bán trong khoảng đó quay lại thành "chưa bán"** và có thể bị bán lần hai. Xem các tin "🛒 Đơn mới" bot đã gửi quản trị sau giờ của bản sao lưu, rồi xóa những món đó khỏi kho.
- **Tiền khách chuyển trong khoảng đó:** đối chiếu lịch sử giao dịch trên SePay với **Quản trị → Tiền vào**. Khoản nào thiếu thì ghi nhận tay, sau khi chắc chắn khoản đó chưa có trong danh sách.
- Xem **Quản trị → Nhật ký** đã có bản sao lưu mới chưa, rồi mua thử một đơn nhỏ.

---

## Dành cho lập trình viên

### Lệnh

| Lệnh | Việc |
|---|---|
| `npm run dev:server` | Chạy máy chủ, tự khởi động lại khi sửa code |
| `npm run dev:web` | Chạy giao diện bằng Vite |
| `npm run build` | Build giao diện vào `web/dist` |
| `npm test` | Chạy toàn bộ kiểm thử |
| `npm run package` | Build rồi đóng gói `shop-deploy.tar.gz` để đưa lên máy chủ |
| `npm run keygen` | Tạo `DATA_KEY` và `SEPAY_API_KEY` |
| `npm run seed` | Thêm sản phẩm mẫu khi kho còn trống |
| `npm run restore -- <file>` | Giải mã một bản sao lưu |

### Công nghệ
Node.js 22 (`node:sqlite`, `node:test`), Express 5, React 19, Vite. Database là một file SQLite, tự nâng cấp cấu trúc khi chạy phiên bản mới.

### Cấu trúc

| Đường dẫn | Nội dung |
|---|---|
| `server/shop.js` | Nghiệp vụ: đơn hàng, kho, ví, nhận tiền, quản trị |
| `server/app.js` | API, đăng nhập, phân quyền, giới hạn tần suất |
| `server/db.js` | Cấu trúc database và các bước nâng cấp |
| `server/coupons.js`, `server/discount.js` | Mã giảm giá. Cách tính tiền giảm dùng chung cho máy chủ và web |
| `server/stats.js` | Số liệu cho mục Thống kê |
| `server/accounts.js`, `server/password.js` | Tài khoản web, liên kết Telegram, băm mật khẩu |
| `server/users.js` | Quản lý khách hàng |
| `server/unitline.js` | Đọc dòng hàng có giá riêng (dùng chung cho máy chủ và web) |
| `server/vault.js`, `server/reveal.js` | Mã hóa dữ liệu, giải mã để xem kho |
| `server/backup.js`, `server/backup-telegram.js` | Sao lưu, khôi phục, gửi bản sao lưu qua Telegram |
| `server/telegram.js`, `server/menu.js` | Bot, menu trong chat, kiểm tra chữ ký Mini App |
| `server/vietqr.js` | Tạo mã VietQR |
| `server/config.js` | Đọc và kiểm tra cấu hình |
| `web/src/` | Giao diện React |
| `test/` | Kiểm thử |

---

## Giấy phép

Đây là **phần mềm thương mại**, không phải mã nguồn mở. Mọi quyền được bảo lưu. Không được sao chép, phân phối lại, bán lại hoặc dùng để vận hành cửa hàng khi chưa có giấy phép của chủ sở hữu.
