import { SheetRecognitionController } from './sheet-recognition.controller'
import { SheetRecognitionService } from './sheet-recognition.service'
import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { DatabaseModule } from '../database/database.module'
import { ResultsModule } from '../results/results.module'
import { MatchReportController, MatchReportOverviewController } from './match-report.controller'
import { MatchReportService } from './match-report.service'
import {
  MatchOfficialSheetsController,
  OfficialSheetMediaController,
  OfficialSheetsAiController,
} from './official-sheet.controller'
import { OfficialSheetAiService } from './official-sheet-ai.service'
import { OfficialSheetService } from './official-sheet.service'

@Module({
  imports: [AuthModule, DatabaseModule, ResultsModule],
  controllers: [
    MatchReportController,
    MatchReportOverviewController,
    SheetRecognitionController,
    MatchOfficialSheetsController,
    OfficialSheetMediaController,
    OfficialSheetsAiController,
  ],
  providers: [MatchReportService, SheetRecognitionService, OfficialSheetService, OfficialSheetAiService],
  exports: [MatchReportService, OfficialSheetService],
})
export class MatchReportModule {}
