import 'dotenv/config';
import bcrypt from 'bcrypt';
import { Role } from '@prisma/client';
import { prisma } from '../config/prisma';

const BCRYPT_SALT_ROUNDS = 12;

async function main(): Promise<void> {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  const name = process.env.ADMIN_NAME?.trim() || 'Admin';

  if (!email || !password) {
    console.error(
      'Usage: Set ADMIN_EMAIL and ADMIN_PASSWORD environment variables before running this script.',
    );
    process.exitCode = 1;
    return;
  }

  if (password.length < 12) {
    console.error('ADMIN_PASSWORD must be at least 12 characters long.');
    process.exitCode = 1;
    return;
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);

  const admin = await prisma.user.upsert({
    where: { email },
    update: {
      name,
      passwordHash,
      role: Role.ADMIN,
    },
    create: {
      name,
      email,
      passwordHash,
      role: Role.ADMIN,
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
    },
  });

  console.log(`Admin account ready: ${admin.email} (id=${admin.id}, role=${admin.role})`);
}

main()
  .catch((error) => {
    console.error('Failed to create admin account:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
