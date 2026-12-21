import {defineConfig} from '@playwright/test';
import {existsSync} from 'node:fs';
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
export default defineConfig({testDir:'frontend/e2e',workers:1,timeout:60000,outputDir:'test-results',use:{headless:true,launchOptions:{executablePath:process.env.CLARA_TEST_BROWSER||(existsSync(edge)?edge:undefined)}}});
