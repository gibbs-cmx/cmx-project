// 각 테스트 파일(워커)이 앱 · Prisma 를 import 하기 전에 환경을 E2E 용으로 맞춘다 (안전장치 포함)
import { prepareE2eEnv } from "./env";

prepareE2eEnv();
