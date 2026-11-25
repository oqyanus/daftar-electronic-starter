import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import dotenv from 'dotenv';
import pg from 'pg';

// Load local secrets without creating or overwriting .env.local.
dotenv.config({ path: '.env.local' });
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL در .env.local تنظیم نشده است. ابتدا PostgreSQL ابری را ایجاد و مقدار اتصال را وارد کنید.');
  process.exit(1);
}
const ssl = (process.env.DATABASE_SSL || 'require').toLowerCase() === 'disable'
  ? false
  : { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' };
const pool = new pg.Pool({ connectionString, ssl, max: 1, connectionTimeoutMillis: 10000 });
let client;
try {
  client = await pool.connect();
  const sqlPath = path.resolve('migrations/0001_daap_core.sql');
  const sql = await fs.readFile(sqlPath, 'utf8');
  const passwordRotationSqlPath = path.resolve('migrations/0002_force_password_change.sql');
  const passwordRotationSql = await fs.readFile(passwordRotationSqlPath, 'utf8');
  const contactEmailSqlPath = path.resolve('migrations/0003_user_contact_email.sql');
  const contactEmailSql = await fs.readFile(contactEmailSqlPath, 'utf8');
  await client.query('BEGIN');
  await client.query(sql);
  await client.query(passwordRotationSql);
  await client.query(contactEmailSql);
  await client.query('COMMIT');
  console.log('مهاجرت پایگاه داده DAAP با موفقیت اجرا شد.');
  console.log('جداول هویت، سازمان، ارز، طرح، اشتراک، پرداخت، دستگاه، سند رمز‌شده و گزارش امنیتی آماده شدند.');
  console.log('پرچم تغییر اجباری رمز اولیه و ستون ایمیل تماس نیز به‌صورت افزایشی اضافه شدند؛ حساب‌های فعلی به‌زور تغییر نمی‌کنند.');
  console.log('طرح‌ها و قیمت‌های اولیه ریالی نیز ثبت شدند؛ قیمت‌های ارزی هنوز باید توسط مدیریت تعیین شوند.');
} catch (error) {
  if (client) await client.query('ROLLBACK').catch(() => undefined);
  console.error('مهاجرت انجام نشد:', error instanceof Error ? error.message : 'خطای ناشناخته');
  process.exitCode = 1;
} finally {
  client?.release();
  await pool.end();
}
