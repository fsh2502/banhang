/** Lỗi nghiệp vụ: `code` được gửi về giao diện, khác với lỗi hệ thống. */
export class ShopError extends Error {
  constructor(code, status = 400, extra = {}) {
    super(code);
    Object.assign(this, { code, status, extra });
  }
}
