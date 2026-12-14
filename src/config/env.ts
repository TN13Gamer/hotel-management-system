import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

export const env = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || 'aurastay-hms-dev-secret-change-in-prod',
  dbPath: process.env.DB_PATH || path.join(rootDir, 'data', 'hms.db'),
  publicDir: path.join(rootDir, 'public'),
  hotel: {
    name: 'AuraStay Grand Hotel',
    tagline: 'Modern Hospitality & Seamless Property Management',
    address: '142 Residency Road, Bengaluru - 560025, Karnataka',
    phone: '+91 80 4123 9800',
    email: 'reservations@aurastay.in',
    gstin: '29AABCA4821K1Z5',
    checkInTime: '14:00',
    checkOutTime: '11:00',
  },
};
