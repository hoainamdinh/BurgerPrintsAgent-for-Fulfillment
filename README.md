# 🍔 BurgerPrints Agent - Trợ Lý AI Fulfillment Đa Năng

**BurgerPrints Agent** là một chatbot trợ lý AI thông minh được thiết kế chuyên biệt cho các Seller chạy Print-on-Demand (POD) trên nền tảng BurgerPrints. Hệ thống cho phép tra cứu catalog, so sánh chi phí giữa các xưởng sản xuất, tính toán biên lợi nhuận (target margin) và tạo đơn hàng hoàn toàn bằng ngôn ngữ tự nhiên.

---

## 🚀 Các Tính Năng Nổi Bật

### 1. Tra Cứu Catalog & Sản Phẩm Thời Gian Thực
* Đồng bộ danh mục sản phẩm (hơn 579 sản phẩm) trực tiếp từ API hệ thống về MongoDB Atlas.
* Hỗ trợ tìm kiếm, lọc theo danh mục (Apparel, Accessories, Home...), xưởng sản xuất, hoặc khu vực địa lý (US, EU, WW).
* Hiển thị bảng màu sắc thực tế trực quan dạng HEX tròn ngay trong khung chat.

### 2. So Sánh Xưởng Sản Xuất & Phí Ship
* Đối chiếu giá base (base cost) và thời gian xử lý đơn hàng giữa các xưởng sản xuất khác nhau (như Rocky, Matterhorn, Vini, v.v.).
* Tính toán phí vận chuyển chi tiết cho các thị trường lớn (Standard, Express...) tương ứng với từng xưởng để tìm ra phương án tối ưu nhất.

### 3. Tối Ưu Hóa Biên Lợi Nhuận (Target Margin Builder)
* Tự động tính toán biên lợi nhuận (%) dựa trên Giá bán mục tiêu, Giá gốc xưởng và Phí vận chuyển thực tế.
* Đề xuất giá bán hợp lý nhất để bảo đảm lợi nhuận mong muốn của Seller.

### 4. Quản Lý Đơn Hàng & Bảo Mật Khóa API
* Bảo mật tối đa: Khóa API cá nhân của Seller (`api-key`) được mã hóa bằng chuẩn AES-256-GCM trước khi lưu vào MongoDB.
* Hỗ trợ tạo đơn hàng nhanh dạng bản nháp (Draft/Sandbox) hoặc đơn thực tế bằng 1 click.
* Tra cứu trạng thái đơn hàng và mã tracking vận đơn trực tiếp qua chat.

---

## 🛠️ Công Nghệ Sử Dụng

* **Backend:** NestJS 10 (TypeScript) • Server-Sent Events (SSE) • MongoDB Atlas (Mongoose) • Redis (Caching & Job Queue) • Google Gemini API (qua AI SDK) • NestJS Schedule.
* **Frontend:** React 18 • Vite • Tailwind CSS (CSS variables theme) • Framer Motion • Lucide React.
* **Môi trường:** Hỗ trợ chạy Mock dịch vụ (`USE_IN_MEMORY_SERVICES=true`) giúp khởi chạy local nhanh không cần cài đặt MongoDB/Redis/R2 vật lý.

---

## 📁 Cấu Trúc Dự Án

```bash
BurgerPrintAgent/
├── backend/      # NestJS API & LLM Agent Engine
├── frontend/     # Giao diện Chatbot (Vite + React)
└── specs/        # Tài liệu thiết kế & Đặc tả tính năng
```

---

## 💻 Hướng Dẫn Cài Đặt & Chạy Ứng Dụng

### Bước 1: Cấu hình biến môi trường
1. Di chuyển vào thư mục `backend/` và copy file `.env.example` thành `.env`:
   ```bash
   cd backend
   cp .env.example .env
   ```
2. Điền khóa **`GEMINI_API_KEY`** của bạn vào file `.env`. Nếu chạy offline/local không cần cài đặt DB, giữ nguyên `USE_IN_MEMORY_SERVICES=true`.

### Bước 2: Khởi chạy Backend
```bash
cd backend
npm install
npm run start:dev
```
*Backend sẽ khởi chạy tại địa chỉ: **http://localhost:3001***

### Bước 3: Khởi chạy Frontend
```bash
cd ../frontend
npm install
npm run dev
```
*Frontend sẽ khởi chạy tại địa chỉ: **http://localhost:5173***

---

## 🔐 Bảo Mật Thông Tin
Mọi thông tin nhạy cảm của bạn (như API key của BurgerPrints) được mã hóa ở mức cơ sở dữ liệu (`aes-256-gcm`). Khóa giải mã được lưu trữ an toàn trong biến môi trường `ENCRYPTION_KEY` trên Server và tuyệt đối không bao giờ hiển thị dưới dạng văn bản thuần hoặc ghi vào file log.
