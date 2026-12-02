import { BadRequestException, Injectable } from "@nestjs/common";

import { formatDate, parseDate } from "../common/date";
import { PrismaService } from "../prisma/prisma.service";

import { holidayRangeError } from "./holiday-range";
import type { ListHolidaysQueryDto } from "./holiday.dto";

/** 공휴일 — 일정 문서(GanttService.get)의 holidays 와 같은 표(holidays) */
@Injectable()
export class HolidayService {
  constructor(private prisma: PrismaService) {}

  /** 날짜순 [{date, name}] — 범위를 주면 양 끝 포함, 생략하면 전체 */
  async list(query: ListHolidaysQueryDto) {
    const error = holidayRangeError(query.from, query.to);
    if (error) throw new BadRequestException(error);
    const rows = await this.prisma.holiday.findMany({
      where:
        query.from && query.to
          ? { date: { gte: parseDate(query.from), lte: parseDate(query.to) } }
          : undefined,
      orderBy: { date: "asc" },
    });
    return rows.map((h) => ({ date: formatDate(h.date), name: h.name }));
  }
}
