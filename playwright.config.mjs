import {defineConfig} from '@playwright/test';
const baseURL='http://127.0.0.1:4470';
const testPassword='synthetic-viewer-fixture-password';
export default defineConfig({
  testDir:'./tests/browser',workers:1,timeout:120000,expect:{timeout:20000},reporter:'list',
  use:{baseURL,channel:process.env.BROWSER_CHANNEL||undefined,viewport:{width:1360,height:900},video:'on'},
  webServer:{command:'npm start',url:baseURL+'/',env:{PORT:'4470',STREAMSPHERE_EPHEMERAL:'1',ACCOUNT_PASSWORDS:JSON.stringify({viewer:testPassword,editor:testPassword}),PLAYBACK_KEY:'browser-test-signing-key-only-not-for-deployment'},timeout:90000},
});
