async (page) => {
  // Use a fresh Chromium page with clipboard-read and clipboard-write permissions.
  await page.locator('#day').press('End')
  const first = page.locator('.folder').first()
  await first.locator('.passed').waitFor()
  if (await first.locator('.counter-label').isVisible()) throw new Error('Stamp overlaps counter')
  const toggle = page.locator('#switch')
  await toggle.click()
  await page.getByText(/2 deadlines get a countdown/).first().waitFor()
  const script = page.locator('#showScript')
  await script.click()
  const code = page.locator('#code pre')
  await code.waitFor()
  const result = await code.evaluate((pre) => {
    const right = document.documentElement.clientWidth
    const clipped = ['#console', '#code', '#code pre'].filter((selector) => {
      const box = document.querySelector(selector).getBoundingClientRect()
      return box.left < 0 || box.right > right + 1
    })
    pre.scrollLeft = pre.scrollWidth
    return { right, clipped, canReadEnd: pre.scrollLeft + pre.clientWidth >= pre.scrollWidth - 1 }
  })
  if (result.clipped.length || !result.canReadEnd) throw new Error(JSON.stringify(result))
  await page.locator('#copyScript').click()
  await page.getByRole('button', { name: 'Copied', exact: true }).waitFor()
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  if (copied.replace(/\r\n/g, '\n') !== await code.textContent()) throw new Error('Incomplete script copy')
  await script.click()
  await code.waitFor({ state: 'hidden' })
}
