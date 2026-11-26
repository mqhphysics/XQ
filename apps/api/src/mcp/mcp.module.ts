import { Module } from '@nestjs/common'

import { AuthModule } from '../auth/auth.module'
import { DatabaseModule } from '../database/database.module'
import { MatchReportModule } from '../match-report/match-report.module'
import { ResultsModule } from '../results/results.module'
import { ScheduleModule } from '../schedule/schedule.module'
import { TechnicalStatisticsModule } from '../technical-statistics/technical-statistics.module'
import { McpAuthService } from './mcp-auth.service'
import { McpController } from './mcp.controller'
import { McpToolsService } from './mcp-tools.service'

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    MatchReportModule,
    ResultsModule,
    ScheduleModule,
    TechnicalStatisticsModule,
  ],
  controllers: [McpController],
  providers: [McpAuthService, McpToolsService],
  exports: [McpAuthService, McpToolsService],
})
export class McpModule {}
