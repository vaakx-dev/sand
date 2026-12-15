import { storedZip } from '@sand/zip'
import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'

export const diagramReply = [
  '[Report](report.pdf)',
  '[Inventory](inventory.sqlite)',
  '[Notes](notes.docx)',
  '```mermaid\nflowchart LR\nHarbor --> Lighthouse\n```',
].join('\n\n')

const fixtures = async (folder: string, page: Page) => {
  await page.setContent('<h1>Report</h1>')
  await page.pdf({ path: join(folder, 'report.pdf') })
  const database = new Database(join(folder, 'inventory.sqlite'))
  database.run("CREATE TABLE supplies (name TEXT); INSERT INTO supplies VALUES ('Compass')")
  database.close()
  const document = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Ship log</w:t></w:r></w:p></w:body></w:document>'
  await Bun.write(join(folder, 'notes.docx'), storedZip([['word/document.xml', new TextEncoder().encode(document)]]))
}

export const renderFiles = async (folder: string, url: string, title: string) => {
  const browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', response => {
    if (response.status() >= 400) errors.push(`${response.status()} ${new URL(response.url()).pathname}`)
  })
  try {
    await fixtures(folder, page)
    await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort())
    await page.goto(url)
    await page.getByText(title, { exact: true }).first().click()
    await page.locator('svg').filter({ hasText: 'Lighthouse' }).first().waitFor()
    await page.locator('[data-file$="report.pdf"]').click()
    await page.getByRole('img', { name: 'Page 1' }).locator('canvas').waitFor()
    await page.locator('[data-file$="inventory.sqlite"]').click()
    await page.getByRole('button', { name: /supplies/ }).click()
    await page.getByRole('cell', { name: 'Compass' }).waitFor()
    await page.locator('[data-file$="notes.docx"]').click()
    await page.locator('[data-word]').getByText('Ship log').waitFor()
    expect(errors).toEqual([])
  } catch (error) {
    console.log(await page.locator('body').innerText(), errors)
    throw error
  } finally {
    await browser.close()
  }
}
