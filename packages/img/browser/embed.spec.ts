import { join } from 'node:path'

import { expect, test } from '@playwright/test'

test.use({ baseURL: 'https://course.example' })

test('the standalone script receives a real cross-origin message and preserves the host namespace', async ({
  page,
}) => {
  const token = 'A'.repeat(43)
  await page.route('/embed.global.js', (route) =>
    route.fulfill({ path: join(import.meta.dirname, '../dist/embed.global.js') }),
  )
  await page.route('/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <main></main><output></output><button>Close</button>
        <script>window.transloadit = { title: 'Lecture notes' }</script>
        <script src="/embed.global.js"></script>
        <script>
          const output = document.querySelector('output')
          const reader = transloadit.preview(document.querySelector('main'), '${token}', {
            workspace: 'course', title: transloadit.title, page: 2, zoom: 'page', lang: 'nl'
          })
          reader.on('ready', () => output.value = 'Reading')
          reader.on('pageChange', page => output.value += ' page ' + page)
          document.querySelector('button').onclick = () => reader.destroy()
        </script>`,
    }),
  )
  await page.route(`https://course.tlcdn.com/d/${token}/**`, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `
        <h1>Lecture notes</h1>
        <script>
          const bridge = { source: 'transloadit-preview', v: 1 }
          parent.postMessage({ ...bridge, type: 'ready' }, '*')
          parent.postMessage({ ...bridge, type: 'pageChange', page: 2 }, '*')
        </script>`,
    }),
  )
  await page.goto('/')
  const iframe = page.getByTitle('Lecture notes')
  await expect(iframe).toHaveAttribute(
    'src',
    `https://course.tlcdn.com/d/${token}/?lang=nl#page=2&zoom=page`,
  )
  await expect(iframe.contentFrame().getByRole('heading', { name: 'Lecture notes' })).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('Reading page 2')
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(iframe).toHaveCount(0)
})
