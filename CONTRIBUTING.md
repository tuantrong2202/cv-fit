# Làm chung CV Fit

## Sửa repo thì web có đổi không?

| Nơi | Tự cập nhật? |
|---|---|
| Web Vercel (https://cv-fit-tau.vercel.app) | **Có**, khoảng 1 phút sau khi có commit mới trên `main`. Nhánh khác không ảnh hưởng web chính. |
| Bản artifact trên Claude | **Không**. Chỉ chủ repo đăng lại được. |

**Lưu ý quan trọng:** Vercel đang dùng gói miễn phí (Hobby) với repo riêng tư. Gói này chỉ deploy commit **do chủ tài khoản Vercel (chủ repo, `thahnpahm`) đứng tên**. Commit do bạn đứng tên có thể bị chặn, Vercel sẽ ghi "Deployment blocked" trên GitHub. Vì vậy mọi thay đổi đi qua Pull Request, và chủ repo merge bằng **"Create a merge commit"**. Commit merge do chủ repo đứng tên nên web vẫn cập nhật. Repo đã tắt Squash và Rebase merge, nên nút merge chỉ còn cách này.

## Quy trình

1. Nhận lời mời làm collaborator trên GitHub, rồi clone repo:
   `git clone https://github.com/thahnpahm/cv-fit.git`
2. Mỗi việc tạo một nhánh riêng, **không push thẳng lên `main`**:
   `git switch -c ten-ban/viec-can-lam` (ví dụ `lan/sua-chu-tieng-anh`)
3. Sửa code, rồi chạy kiểm tra: `node check.mjs`. Phải ra đủ các dòng `ok`.
4. Push nhánh lên và mở Pull Request vào `main`. Điền mẫu PR.
5. GitHub tự chạy `node check.mjs` (mục **Checks** trong PR). Nếu đỏ thì sửa trước khi nhờ duyệt.
6. Chủ repo xem và merge. Đừng tự merge PR của mình.

Trước khi bắt đầu việc mới: `git switch main && git pull` để lấy bản mới nhất.

## Chạy thử trên máy

- Cần Node 20 trở lên và Python (hoặc bất kỳ máy chủ tĩnh nào).
- Chạy `python -m http.server 8765` trong thư mục repo, rồi mở http://localhost:8765.
- Phần không dùng AI (tìm việc, chấm điểm, làm CV, sửa CV theo tin) chạy đủ trên máy.
- Phần AI (nhận xét, hỏi thêm, viết lại CV, đọc ảnh) cần `/api` trên Vercel nên chỉ thử được trên web thật sau khi merge.

## File nào làm gì

| File | Nội dung | Ghi chú khi sửa |
|---|---|---|
| `index.html` | Giao diện, CSS, chữ 2 thứ tiếng (bảng `T = { vi, en }`) | Thêm chữ mới thì thêm **cả `vi` và `en`** |
| `engine.js` | Máy chấm không AI: từ điển kỹ năng, TF-IDF, Naive Bayes, đọc JD, làm và sửa CV | Sửa xong chạy thêm `node train.mjs` để xem độ chính xác có giảm không |
| `cv.js` | Mẫu CV Harvard, xuất PDF / Word / HTML | |
| `api/_tools.js` | Prompt và công cụ cho AI (Gemini) | Giữ nguyên luật "không bịa thông tin" |
| `api/chat.js`, `api/fetch.js`, `api/health.js` | Máy chủ gọi AI (chat qua chuỗi nguồn miễn phí, CV Studio qua Gemini), đọc link tin tuyển dụng, kiểm tra từng nguồn AI | |
| `api/agents.js`, `api/_agents.js` | Nhóm agent: Chọn việc, Cố vấn, Tìm việc, Viết CV, Kiểm tra (code) | Agent mới thì thêm vào `AGENTS` và thêm test vào `check.mjs` |
| `api/_llm.js` | Gọi lần lượt các nguồn AI miễn phí, nguồn nào hết lượt thì bỏ qua | Mỗi hãng một tài khoản, không xoay vòng nhiều key |
| `jobs.js` | 300 tin tuyển dụng TopCV 2025 (bộ VietJobs) | **Không sửa tay** |
| `check.mjs` | Bộ kiểm tra tự động | Thêm tính năng thì thêm 1 dòng `assert` |

## Luật

- **Không bao giờ commit API key** hay file `.env`. Key Gemini chỉ nằm trong cài đặt của Vercel.
- Mỗi PR làm một việc nhỏ, có mô tả đã sửa gì và đã thử thế nào.
- AI không được bịa thông tin vào CV. Mọi tính năng AI mới phải để máy chấm offline kiểm tra lại, như cách "Viết lại CV bằng AI" đang làm.
- Không đưa CV thật của ai vào repo. Dùng CV mẫu.
- Commit message ngắn, bằng tiếng Anh, viết điều đã làm (ví dụ `Fix English labels on job cards`).
- Quota Gemini miễn phí rất ít, thử AI vừa phải.
