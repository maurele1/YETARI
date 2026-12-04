import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Database checks for /health, through the shared Prisma connection pool. */
@Injectable()
export class DatabaseService {
  constructor(private readonly prisma: PrismaService) {}

  async ping(): Promise<boolean> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }

  async postgisVersion(): Promise<string | null> {
    try {
      const rows = await this.prisma.$queryRaw<Array<{ v: string }>>`SELECT PostGIS_Lib_Version() AS v`;
      return rows[0]?.v ?? null;
    } catch {
      return null;
    }
  }
}
