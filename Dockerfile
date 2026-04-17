# ใช้ Node.js เวอร์ชันเสถียร (LTS)
FROM node:18-alpine

# สร้างโฟลเดอร์ทำงาน
WORKDIR /app

# คัดลอก package.json เพื่อติดตั้ง dependencies
COPY package*.json ./

# ติดตั้ง dependencies
RUN npm install

# คัดลอกไฟล์ทั้งหมดที่เหลือ
COPY . .

# สร้างโฟลเดอร์เก็บข้อมูล
RUN mkdir -p /app/data

# เปิดพอร์ต 1556
EXPOSE 1556

# คำสั่งรัน Server
CMD ["node", "server.js"]