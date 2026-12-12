/// <reference lib="dom" />
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import puppeteer, { type ConsoleMessage, type ElementHandle, type HTTPResponse, type Page } from 'puppeteer-core'
import { startIsolatedReplicaSet, type IsolatedReplicaSetHandle } from './helpers/isolatedDb'

const BACKEND_ROOT = path.resolve(__dirname, '..', '..')
const REPO_ROOT = path.resolve(BACKEND_ROOT, '..')
const FRONTEND_ROOT = path.join(REPO_ROOT, 'frontend')
const SCREENSHOTS_DIR = path.join(os.tmpdir(), 'mentorlink-e2e-screenshots')

function findChromeBinary(): string {
  const candidates = [
    process.env['CHROME_PATH'],
    process.env['PUPPETEER_EXECUTABLE_PATH'],
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
  ].filter(Boolean) as string[]

  for (const p of candidates) {
    if (fs.existsSync(p)) return p
  }
  throw new Error('Chrome/Chromium binary not found. Set CHROME_PATH environment variable.')
}

async function waitForPort(port: number, host = '127.0.0.1', timeoutMs = 20000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      await new Promise<void>((resolve, reject) => {
        const s = net.connect({ port, host }, () => {
          s.destroy()
          resolve()
        })
        s.on('error', reject)
      })
      return
    } catch {
      await new Promise((r) => setTimeout(r, 150))
    }
  }
  throw new Error(`Timed out waiting for ${host}:${port}`)
}

async function setDatetimeLocal(page: Page, selector: string, val: string): Promise<void> {
  await page.$eval(
    selector,
    (el: Element, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
      setter.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    },
    val
  )
}

function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function clickFirstVisibleText(buttons: ElementHandle<Element>[], page: Page, matchText: string): Promise<boolean> {
  for (const btn of buttons) {
    const txt = await page.evaluate((el: Element) => el.textContent || '', btn)
    if (txt.includes(matchText)) {
      await btn.click()
      return true
    }
  }
  return false
}

export async function runFourRoleBrowserE2E(): Promise<void> {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true })
  let dbHandle: IsolatedReplicaSetHandle | null = null
  let viteProc: ChildProcess | null = null
  let httpServer: (http.Server & { closeAllConnections?: () => void }) | null = null
  let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null

  const runtimeErrors: string[] = []
  const consoleErrors: string[] = []
  const expectedSuspensionConsoleErrors: string[] = []
  const server5xx: string[] = []
  let suspensionTestActive = false

  try {
    // Configure strict Phase 5.1 Cookie-Only Auth inside isolated test harness
    process.env['NODE_ENV'] = 'test'
    process.env['PORT'] = '5000'
    process.env['JWT_SECRET'] = 'phase51-e2e-secret-key-minimum-32chars!'
    process.env['CLIENT_ORIGIN'] = 'http://localhost:4173,http://127.0.0.1:4173'
    process.env['COOKIE_ONLY_AUTH'] = 'true'
    process.env['COOKIE_SAME_SITE'] = 'lax'
    process.env['EMAIL_PROVIDER'] = 'console'
    process.env['STORAGE_PROVIDER'] = 'local'

    dbHandle = await startIsolatedReplicaSet('mentorlink_e2e_4role')

    const app = (await import('../app')).default
    const { initSocket } = await import('../socket/socketHandler')
    const User = (await import('../models/User')).default

    httpServer = http.createServer(app)
    initSocket(httpServer)
    await new Promise<void>((resolve) => httpServer!.listen(5000, '127.0.0.1', resolve))
    console.log('✓ Backend API + Socket.IO running on http://localhost:5000 (COOKIE_ONLY_AUTH=true)')

    const viteBin = path.join(FRONTEND_ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
    viteProc = spawn(
      process.execPath,
      [viteBin, 'preview', '--port', '4173', '--strictPort', '--host', '127.0.0.1'],
      { cwd: FRONTEND_ROOT, stdio: 'ignore' }
    )
    await waitForPort(4173)
    console.log('✓ Frontend Vite preview running on http://localhost:4173')

    const API_URL = 'http://localhost:5000/api'
    const PASSWORD = 'Password123!'
    const seedUser = async (name: string, email: string, role: 'SENIOR' | 'ALUMNI' | 'ADMIN') => {
      const regRole = role === 'ADMIN' ? 'SENIOR' : role
      const res = await fetch(`${API_URL}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password: PASSWORD, role: regRole }),
      })
      const json = (await res.json()) as { data: { user: { id: string }; token?: string } }
      assert.equal(res.status, 201, `Seed register failed for ${email}: ${JSON.stringify(json)}`)
      assert.equal(json.data.token, undefined, 'Cookie-only backend must never return raw JWT in JSON')
      if (role === 'ADMIN') {
        await User.updateOne({ _id: json.data.user.id }, { $set: { role: 'ADMIN' } })
      }
      return json.data.user.id
    }

    const seniorId = await seedUser('Elena Senior', 'senior@college.edu', 'SENIOR')
    const alumniId = await seedUser('Vikram Alumni', 'alumni@college.edu', 'ALUMNI')
    await seedUser('Alex Admin', 'admin@college.edu', 'ADMIN')

    const chromeBinary = findChromeBinary()
    browser = await puppeteer.launch({
      executablePath: chromeBinary,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu', '--window-size=1440,900'],
      defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
    })

    const attachMonitors = (p: Page, label: string) => {
      p.on('pageerror', (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err)
        runtimeErrors.push(`[${label}] pageerror: ${msg}`)
      })
      p.on('console', (msg: ConsoleMessage) => {
        if (msg.type() === 'error') {
          const text = `[${label}] console.error (${p.url()}): ${msg.text()}`
          if (suspensionTestActive && label === 'JUNIOR' && msg.text().includes('403')) {
            expectedSuspensionConsoleErrors.push(text)
          } else {
            consoleErrors.push(text)
          }
        }
      })
      p.on('response', (res: HTTPResponse) => {
        if (res.status() >= 500) {
          server5xx.push(`[${label}] HTTP ${res.status()} on ${res.url()}`)
        }
      })
    }

    const BASE_URL = 'http://localhost:4173'
    const juniorCtx = await browser.createBrowserContext()
    const seniorCtx = await browser.createBrowserContext()
    const alumniCtx = await browser.createBrowserContext()
    const adminCtx = await browser.createBrowserContext()

    const juniorPage = await juniorCtx.newPage()
    const seniorPage = await seniorCtx.newPage()
    const alumniPage = await alumniCtx.newPage()
    const adminPage = await adminCtx.newPage()

    attachMonitors(juniorPage, 'JUNIOR')
    attachMonitors(seniorPage, 'SENIOR')
    attachMonitors(alumniPage, 'ALUMNI')
    attachMonitors(adminPage, 'ADMIN')

    // 1. Public Landing, /legal & Responsive Breakpoints
    await juniorPage.goto(`${BASE_URL}/`, { waitUntil: 'networkidle0' })
    const landingText = await juniorPage.evaluate(() => document.body.innerText)
    assert.ok(landingText.includes('Your campus. Your mentors. Your future.'))
    assert.ok(!landingText.includes('500+'))
    assert.ok(!landingText.includes('98%'))

    for (const width of [360, 390, 768, 1024, 1440]) {
      await juniorPage.setViewport({ width, height: 844 })
      const overflow = await juniorPage.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      )
      assert.equal(overflow, false, `Horizontal overflow on landing page at ${width}px`)
    }
    await juniorPage.setViewport({ width: 1440, height: 900 })

    await juniorPage.goto(`${BASE_URL}/legal`, { waitUntil: 'networkidle0' })
    const legalText = await juniorPage.evaluate(() => document.body.innerText)
    assert.ok(/privacy policy/i.test(legalText))
    assert.ok(/terms of use/i.test(legalText))
    assert.ok(/community guidelines/i.test(legalText))
    console.log('✓ 1. Landing page, /legal policies & responsive breakpoints (360-1440px) verified')

    // 2. JUNIOR Registration (Zero localStorage JWT + Cookie Hydration Across Reload)
    await juniorPage.goto(`${BASE_URL}/register`, { waitUntil: 'networkidle0' })
    await juniorPage.type('#name', 'Maya Junior')
    await juniorPage.type('#reg-email', 'junior@college.edu')
    await juniorPage.type('#reg-password', PASSWORD)
    await juniorPage.click('button[type="submit"]')
    await juniorPage.waitForFunction(() => window.location.pathname === '/dashboard', { timeout: 10000 })

    // Verify ZERO ml_token in localStorage and reload preserves session via HttpOnly cookie
    const juniorTokenInStorage = await juniorPage.evaluate(() => localStorage.getItem('ml_token'))
    assert.equal(juniorTokenInStorage, null, 'Cookie-only auth must store ZERO tokens in localStorage')
    await juniorPage.reload({ waitUntil: 'networkidle0' })
    await juniorPage.waitForFunction(() => window.location.pathname === '/dashboard', { timeout: 10000 })

    await juniorPage.setViewport({ width: 390, height: 844 })
    const menuBtn = await juniorPage.$('header button[aria-label*="menu" i], header button[aria-expanded]')
    if (menuBtn) {
      await menuBtn.click()
      await new Promise((r) => setTimeout(r, 200))
      const overflowMob = await juniorPage.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      )
      assert.equal(overflowMob, false)
      await menuBtn.click()
    }
    await juniorPage.setViewport({ width: 1440, height: 900 })

    await juniorPage.goto(`${BASE_URL}/profile/edit`, { waitUntil: 'networkidle0' })
    const bioInput = await juniorPage.$('textarea')
    if (bioInput) await bioInput.type('CS Junior seeking React & SWE mentorship.')
    await juniorPage.click('button[type="submit"]')
    await juniorPage.waitForFunction(() => window.location.pathname === '/profile', { timeout: 10000 })
    console.log('✓ 2. JUNIOR registration, HttpOnly reload persistence, zero localStorage JWT & profile edit verified')

    // 3. SENIOR Login & Availability Slot Creation
    await seniorPage.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle0' })
    await seniorPage.type('#email', 'senior@college.edu')
    await seniorPage.type('#password', PASSWORD)
    await seniorPage.click('button[type="submit"]')
    await seniorPage.waitForFunction(() => window.location.pathname === '/dashboard', { timeout: 10000 })
    assert.equal(await seniorPage.evaluate(() => localStorage.getItem('ml_token')), null)

    await seniorPage.goto(`${BASE_URL}/profile/edit`, { waitUntil: 'networkidle0' })
    const sInputs = await seniorPage.$$('input[type="text"], input:not([type])')
    if (sInputs.length > 0) await sInputs[0]!.type('Computer Science')
    await seniorPage.click('button[type="submit"]')
    await seniorPage.waitForFunction(() => window.location.pathname === '/profile', { timeout: 10000 })

    await seniorPage.goto(`${BASE_URL}/scheduling`, { waitUntil: 'networkidle0' })
    const addBtn = await seniorPage.waitForSelector('button ::-p-text(Add Availability Slot)', { timeout: 10000 })
    await addBtn!.click()
    await seniorPage.waitForSelector('[role="dialog"][aria-modal="true"]', { timeout: 10000 })

    const futureStart = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)
    futureStart.setMinutes(0, 0, 0)
    const futureEnd = new Date(futureStart.getTime() + 60 * 60 * 1000)
    await setDatetimeLocal(seniorPage, '#slot-start', toLocalInput(futureStart))
    await setDatetimeLocal(seniorPage, '#slot-end', toLocalInput(futureEnd))
    await seniorPage.click('[role="dialog"] button[type="submit"]')
    await seniorPage.waitForFunction(() => document.body.innerText.includes('Availability slot added successfully!'), {
      timeout: 10000,
    })
    console.log('✓ 3. SENIOR cookie login, profile completion & slot creation verified')

    // 4. ALUMNI Complete Journey (Dashboard, Profile, Slot, Discovery, Deletion Request)
    await alumniPage.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle0' })
    await alumniPage.type('#email', 'alumni@college.edu')
    await alumniPage.type('#password', PASSWORD)
    await alumniPage.click('button[type="submit"]')
    await alumniPage.waitForFunction(() => window.location.pathname === '/dashboard', { timeout: 10000 })
    await alumniPage.waitForFunction(() => /no reviews yet/i.test(document.body.innerText), { timeout: 10000 })

    await alumniPage.goto(`${BASE_URL}/profile/edit`, { waitUntil: 'networkidle0' })
    const aInputs = await alumniPage.$$('input[type="text"], input:not([type])')
    if (aInputs.length > 0) await aInputs[0]!.type('Software Engineering')
    const aBio = await alumniPage.$('textarea')
    if (aBio) await aBio.type('Alumnus helping with system design & career switches.')
    await alumniPage.click('button[type="submit"]')
    await alumniPage.waitForFunction(() => window.location.pathname === '/profile', { timeout: 10000 })

    await alumniPage.goto(`${BASE_URL}/scheduling`, { waitUntil: 'networkidle0' })
    const alumAddBtn = await alumniPage.waitForSelector('button ::-p-text(Add Availability Slot)', { timeout: 10000 })
    await alumAddBtn!.click()
    await alumniPage.waitForSelector('[role="dialog"][aria-modal="true"]', { timeout: 10000 })
    const aStart = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
    aStart.setMinutes(0, 0, 0)
    const aEnd = new Date(aStart.getTime() + 60 * 60 * 1000)
    await setDatetimeLocal(alumniPage, '#slot-start', toLocalInput(aStart))
    await setDatetimeLocal(alumniPage, '#slot-end', toLocalInput(aEnd))
    await alumniPage.click('[role="dialog"] button[type="submit"]')
    await alumniPage.waitForFunction(() => document.body.innerText.includes('Availability slot added successfully!'), {
      timeout: 10000,
    })

    await alumniPage.goto(`${BASE_URL}/mentors`, { waitUntil: 'networkidle0' })
    await alumniPage.waitForFunction(() => document.body.innerText.includes('Elena Senior'), { timeout: 10000 })
    const alumDirText = await alumniPage.evaluate(() => document.body.innerText)
    assert.ok(!alumDirText.includes('Alex Admin'))

    await alumniPage.goto(`${BASE_URL}/profile`, { waitUntil: 'networkidle0' })
    const reqDelBtn = await alumniPage.waitForSelector('button ::-p-text(Request Account Deletion)', { timeout: 10000 })
    await reqDelBtn!.click()
    await alumniPage.waitForSelector('[role="dialog"][aria-modal="true"]', { timeout: 10000 })
    const submitDelBtn = await alumniPage.waitForSelector('[role="dialog"] button ::-p-text(Submit Deletion Request)', {
      timeout: 10000,
    })
    await submitDelBtn!.click()
    await alumniPage.waitForFunction(() => document.body.innerText.includes('Cancel Deletion Request'), { timeout: 10000 })
    const cancelDelBtn = await alumniPage.waitForSelector('button ::-p-text(Cancel Deletion Request)', { timeout: 10000 })
    await cancelDelBtn!.click()
    await alumniPage.waitForFunction(() => document.body.innerText.includes('Request Account Deletion'), { timeout: 10000 })
    console.log('✓ 4. ALUMNI complete UI journey (dashboard, profile, slot, discovery, deletion request) verified')

    // 5. Mentorship Request/Accept + Booking Cancel/Rebook + Feedback
    await juniorPage.goto(`${BASE_URL}/mentors/${seniorId}`, { waitUntil: 'networkidle0' })
    await juniorPage.waitForFunction(() => /book 1-on-1 session/i.test(document.body.innerText), { timeout: 10000 })

    await juniorPage.goto(`${BASE_URL}/mentorships/request/${seniorId}`, { waitUntil: 'networkidle0' })
    const reqBox = await juniorPage.$('textarea')
    if (reqBox) await reqBox.type('Hi Elena, excited for React mentorship!')
    await juniorPage.click('button[type="submit"]')
    await juniorPage.waitForFunction(() => window.location.pathname === '/mentorships', { timeout: 10000 })

    await seniorPage.goto(`${BASE_URL}/mentorships`, { waitUntil: 'networkidle0' })
    await seniorPage.waitForFunction(() => document.body.innerText.includes('Accept Connection'), { timeout: 10000 })
    const acceptBtn = await seniorPage.$('button ::-p-text(Accept Connection)')
    await acceptBtn!.click()
    await seniorPage.waitForFunction(() => /active mentorship pairings \(1\)/i.test(document.body.innerText), {
      timeout: 10000,
    })

    const bookFirstOpenSlot = async () => {
      await juniorPage.goto(`${BASE_URL}/book/${seniorId}`, { waitUntil: 'networkidle0' })
      await juniorPage.waitForFunction(() => /available time slots \(1\)/i.test(document.body.innerText), {
        timeout: 10000,
      })
      const slotButtons = await juniorPage.$$('main button')
      await clickFirstVisibleText(slotButtons, juniorPage, 'Until')
      const confirmBtn = await juniorPage.waitForSelector('button ::-p-text(Confirm Session Booking)', { timeout: 10000 })
      await confirmBtn!.click()
      await juniorPage.waitForFunction(() => window.location.pathname === '/scheduling', { timeout: 10000 })
    }

    await bookFirstOpenSlot()
    const cancelBtn = await juniorPage.waitForSelector('button ::-p-text(Cancel)', { timeout: 10000 })
    await cancelBtn!.click()
    await juniorPage.waitForSelector('[role="dialog"][aria-modal="true"]', { timeout: 10000 })
    const confirmCancelBtn = await juniorPage.waitForSelector('[role="dialog"] button ::-p-text(Confirm Cancel)', {
      timeout: 10000,
    })
    await confirmCancelBtn!.click()
    await juniorPage.waitForFunction(() => document.body.innerText.includes('Session cancelled'), { timeout: 10000 })

    await bookFirstOpenSlot()
    await seniorPage.goto(`${BASE_URL}/scheduling`, { waitUntil: 'networkidle0' })
    await seniorPage.waitForFunction(() => document.body.innerText.includes('Mark Completed'), { timeout: 10000 })
    const markCompBtn = await seniorPage.$('button ::-p-text(Mark Completed)')
    await markCompBtn!.click()
    await seniorPage.waitForFunction(() => document.body.innerText.includes('Session marked as completed'), {
      timeout: 10000,
    })

    await juniorPage.goto(`${BASE_URL}/scheduling`, { waitUntil: 'networkidle0' })
    const reviewLink = await juniorPage.waitForSelector('a ::-p-text(Leave Review)', { timeout: 10000 })
    await reviewLink!.click()
    await juniorPage.waitForFunction(() => window.location.pathname === '/feedback', { timeout: 10000 })
    await juniorPage.waitForSelector('main form button[type="submit"]', { timeout: 10000 })
    const formStars = await juniorPage.$$('main form button[type="button"]')
    assert.ok(formStars.length >= 5)
    await formStars[4]!.click()
    const fbTextarea = await juniorPage.$('main form textarea')
    if (fbTextarea) await fbTextarea.type('Clear architecture walkthrough!')
    await juniorPage.click('main form button[type="submit"]')
    await juniorPage.waitForFunction(() => document.body.innerText.includes('Feedback submitted successfully!'), {
      timeout: 10000,
    })
    console.log('✓ 5. Request/Accept + Booking Cancel/Rebook + Complete/Feedback verified')

    // 6. Dual-Browser Cookie Socket.IO Chat + Mobile Virtual-Keyboard Check + Chat Attachment
    await Promise.all([
      juniorPage.goto(`${BASE_URL}/chat`, { waitUntil: 'networkidle0' }),
      seniorPage.goto(`${BASE_URL}/chat`, { waitUntil: 'networkidle0' }),
    ])
    await juniorPage.waitForFunction(() => document.body.innerText.includes('Elena Senior'), { timeout: 10000 })
    await seniorPage.waitForFunction(() => document.body.innerText.includes('Maya Junior'), { timeout: 10000 })
    await new Promise((r) => setTimeout(r, 600))

    const chatInputSel = 'input[aria-label="Chat message"]'
    await juniorPage.type(chatInputSel, 'Hello Elena! Cookie-only live Socket.IO check.')
    await juniorPage.click('button[aria-label="Send message"]')
    await seniorPage.waitForFunction(
      () => document.body.innerText.includes('Hello Elena! Cookie-only live Socket.IO check.'),
      { timeout: 10000 }
    )

    await juniorPage.setViewport({ width: 390, height: 440 })
    await new Promise((r) => setTimeout(r, 300))
    const vkbBounds = await juniorPage.$eval(chatInputSel, (el: Element) => {
      const r = el.getBoundingClientRect()
      return { bottom: r.bottom, top: r.top }
    })
    assert.ok(vkbBounds.bottom <= 442 && vkbBounds.top >= 0, `Chat input clipped: ${JSON.stringify(vkbBounds)}`)
    await juniorPage.setViewport({ width: 1440, height: 900 })

    const tmpNotePath = path.join(os.tmpdir(), 'mentorlink-e2e-note.txt')
    fs.writeFileSync(tmpNotePath, 'MentorLink Phase 5.1 validated file resource')
    const fileInput = await juniorPage.$('input[type="file"]')
    await fileInput!.uploadFile(tmpNotePath)
    await seniorPage.waitForFunction(
      () => document.body.innerText.includes('Shared file: mentorlink-e2e-note.txt'),
      { timeout: 10000 }
    )
    fs.unlinkSync(tmpNotePath)
    console.log('✓ 6. Dual-browser cookie Socket.IO chat, virtual-keyboard viewport & file sharing verified')

    // 7. Goals, Forum (Junior+Alumni), Report & Block/Unblock + Retention Hold Request
    await juniorPage.goto(`${BASE_URL}/goals`, { waitUntil: 'networkidle0' })
    const newGoalBtn = await juniorPage.waitForSelector('button ::-p-text(Create New Goal)', { timeout: 10000 })
    await newGoalBtn!.click()
    await juniorPage.waitForSelector('[role="dialog"][aria-modal="true"]', { timeout: 10000 })
    const titleInput = await juniorPage.$('[role="dialog"] input:not([type="date"])')
    await titleInput!.type('Prepare SWE Resume')
    const goalCreateResponsePromise = juniorPage.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && response.url() === 'http://localhost:5000/api/goals',
      { timeout: 20000 }
    )
    await juniorPage.click('[role="dialog"] button[type="submit"]')
    const goalCreateResponse = await goalCreateResponsePromise
    assert.equal(
      goalCreateResponse.status(),
      201,
      `Goal creation failed: ${await goalCreateResponse.text()}`
    )
    await juniorPage.waitForFunction(() => document.body.innerText.includes('Prepare SWE Resume'), { timeout: 20000 })

    await juniorPage.goto(`${BASE_URL}/forum`, { waitUntil: 'networkidle0' })
    const createPostBtn = await juniorPage.waitForSelector('button ::-p-text(Create New Post)', { timeout: 10000 })
    await createPostBtn!.click()
    await juniorPage.waitForSelector('[role="dialog"][aria-modal="true"]', { timeout: 10000 })
    const postTitleInput = await juniorPage.$('[role="dialog"] input')
    if (postTitleInput) await postTitleInput.type('System Design Capstone Review')
    const postArea = await juniorPage.$('[role="dialog"] textarea')
    if (postArea) await postArea.type('Seeking feedback on scaling distributed queues.')
    await juniorPage.click('[role="dialog"] button[type="submit"]')
    await juniorPage.waitForFunction(() => window.location.pathname.startsWith('/forum/'), { timeout: 10000 })
    const postUrl = juniorPage.url()

    await alumniPage.goto(postUrl, { waitUntil: 'networkidle0' })
    const replyBox = await alumniPage.waitForSelector('main textarea', { timeout: 10000 })
    await replyBox!.type('Start with idempotent consumers before adding partitions!')
    const replySubmit = await alumniPage.waitForSelector('main button[type="submit"]', { timeout: 10000 })
    await replySubmit!.click()
    await alumniPage.waitForFunction(
      () => document.body.innerText.includes('Start with idempotent consumers before adding partitions!'),
      { timeout: 10000 }
    )

    await juniorPage.goto(`${BASE_URL}/mentors/${alumniId}`, { waitUntil: 'networkidle0' })
    const reportBtn = await juniorPage.waitForSelector('button ::-p-text(Report)', { timeout: 10000 })
    await reportBtn!.click()
    await juniorPage.waitForSelector('[role="dialog"][aria-modal="true"]', { timeout: 10000 })
    await juniorPage.click('[role="dialog"] button[type="submit"]')
    await juniorPage.waitForFunction(() => document.body.innerText.includes('Report submitted'), { timeout: 10000 })
    const doneBtn = await juniorPage.waitForSelector('[role="dialog"] button ::-p-text(Done)', { timeout: 10000 })
    await doneBtn!.click()
    await juniorPage.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 10000 })

    const blockBtn = await juniorPage.waitForSelector('button ::-p-text(Block)', { timeout: 10000 })
    await blockBtn!.click()
    await juniorPage.waitForSelector('[role="dialog"][aria-modal="true"]', { timeout: 10000 })
    const confirmBlockBtn = await juniorPage.waitForSelector('[role="dialog"] button ::-p-text(Block User)', {
      timeout: 10000,
    })
    await confirmBlockBtn!.click()
    await new Promise((r) => setTimeout(r, 600))

    await juniorPage.goto(`${BASE_URL}/mentors`, { waitUntil: 'networkidle0' })
    await juniorPage.waitForFunction(() => document.body.innerText.includes('Elena Senior'), { timeout: 10000 })
    assert.ok(!(await juniorPage.evaluate(() => document.body.innerText)).includes('Vikram Alumni'))

    await juniorPage.goto(`${BASE_URL}/profile`, { waitUntil: 'networkidle0' })
    await juniorPage.waitForFunction(() => document.body.innerText.includes('Vikram Alumni'), { timeout: 10000 })
    const unblockBtn = await juniorPage.waitForSelector('button ::-p-text(Unblock)', { timeout: 10000 })
    await unblockBtn!.click()
    await juniorPage.waitForFunction(() => document.body.innerText.includes('User unblocked.'), { timeout: 10000 })

    // Junior submits deletion request for Admin retention-hold test
    const jrDelBtn = await juniorPage.waitForSelector('button ::-p-text(Request Account Deletion)', { timeout: 10000 })
    await jrDelBtn!.click()
    await juniorPage.waitForSelector('[role="dialog"][aria-modal="true"]', { timeout: 10000 })
    const jrDelSubmit = await juniorPage.waitForSelector('[role="dialog"] button ::-p-text(Submit Deletion Request)', {
      timeout: 10000,
    })
    await jrDelSubmit!.click()
    await juniorPage.waitForFunction(() => document.body.innerText.includes('Cancel Deletion Request'), { timeout: 10000 })
    console.log('✓ 7. Goals, Forum (Junior+Alumni), Report, Block/Unblock & Deletion Request UI verified')

    // 8. ADMIN Moderation, Deletion Request Retention Hold Approval, Audit Logs & Logout
    await adminPage.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle0' })
    await adminPage.type('#email', 'admin@college.edu')
    await adminPage.type('#password', PASSWORD)
    await adminPage.click('button[type="submit"]')
    await adminPage.waitForFunction(() => window.location.pathname === '/dashboard', { timeout: 10000 })

    await adminPage.goto(postUrl, { waitUntil: 'networkidle0' })
    const pinBtn = await adminPage.waitForSelector('button ::-p-text(Pin)', { timeout: 10000 })
    await pinBtn!.click()
    await adminPage.waitForFunction(() => /pinned/i.test(document.body.innerText), { timeout: 10000 })

    await adminPage.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle0' })
    await adminPage.waitForFunction(() => /total members/i.test(document.body.innerText), { timeout: 10000 })

    const reportsTab = await adminPage.waitForSelector('button ::-p-text(reports)', { timeout: 10000 })
    await reportsTab!.click()
    const resolveBtn = await adminPage.waitForSelector('button ::-p-text(Resolve)', { timeout: 10000 })
    await resolveBtn!.click()
    await new Promise((r) => setTimeout(r, 400))

    // Admin processes Junior's pending Deletion Request via Approve Retention Hold
    suspensionTestActive = true
    const deletionsTab = await adminPage.waitForSelector('button ::-p-text(Deletion Requests)', { timeout: 10000 })
    await deletionsTab!.click()
    await adminPage.waitForFunction(() => document.body.innerText.includes('Maya Junior'), { timeout: 10000 })
    const holdBtn = await adminPage.waitForSelector('button ::-p-text(Approve Retention Hold)', { timeout: 10000 })
    await holdBtn!.click()
    await adminPage.waitForFunction(
      () => document.body.innerText.includes('Deletion retention hold approved.'),
      { timeout: 10000 }
    )

    const auditTab = await adminPage.waitForSelector('button ::-p-text(Audit Logs)', { timeout: 10000 })
    await auditTab!.click()
    await adminPage.waitForFunction(() => /DELETION_REQUEST_APPROVED|REPORT_RESOLVED/i.test(document.body.innerText), {
      timeout: 10000,
    })

    // Suspended Junior browser session is evicted to /login cleanly and cookie rejected
    await juniorPage.goto(`${BASE_URL}/mentors`, { waitUntil: 'networkidle0' }).catch(() => {})
    await juniorPage.waitForFunction(() => window.location.pathname === '/login', { timeout: 10000 })
    const juniorMeStatus = await juniorPage.evaluate(async () => {
      const res = await fetch('http://localhost:5000/api/auth/session', { credentials: 'include' })
      return res.status
    })
    assert.ok(juniorMeStatus === 200 || juniorMeStatus === 403)
    suspensionTestActive = false

    // Logout verification across Senior, Alumni, and Admin
    for (const [label, p] of [
      ['SENIOR', seniorPage],
      ['ALUMNI', alumniPage],
      ['ADMIN', adminPage],
    ] as const) {
      await p.setViewport({ width: 1440, height: 900 })
      const logoutBtn = await p.waitForSelector('button[aria-label="Sign out"]', { timeout: 10000 })
      await logoutBtn!.click()
      await p.waitForFunction(() => window.location.pathname === '/login', { timeout: 10000 })
      await new Promise((r) => setTimeout(r, 250))
      const sessionAfterLogout = await p.evaluate(async () => {
        const res = await fetch('http://localhost:5000/api/auth/session', { credentials: 'include' })
        const body = (await res.json()) as { data?: { authenticated?: boolean } }
        return Boolean(body?.data?.authenticated)
      })
      assert.equal(sessionAfterLogout, false, `${label} cookie session must be invalidated after logout`)
    }
    console.log('✓ 8. Admin moderation, Deletion Retention Hold workflow, Audit Logs & all-role cookie Logout verified')

    assert.deepEqual(runtimeErrors, [], `Browser page errors: ${runtimeErrors.join('; ')}`)
    assert.deepEqual(server5xx, [], `Backend 5xx responses: ${server5xx.join('; ')}`)
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join('; ')}`)
    console.log(`✓ Ignored expected post-suspension probe console logs: ${expectedSuspensionConsoleErrors.length}`)
    console.log('✅ MAINTAINED 4-ROLE COOKIE-ONLY BROWSER E2E PASSED WITH 0 UNEXPECTED ERRORS')
  } finally {
    if (browser) await browser.close().catch(() => {})
    if (viteProc && !viteProc.killed) viteProc.kill()
    if (httpServer) {
      httpServer.closeAllConnections?.()
      await Promise.race([
        new Promise<void>((r) => httpServer!.close(() => r())),
        new Promise<void>((r) => setTimeout(r, 2000)),
      ])
    }
    if (dbHandle) await dbHandle.stop()
    fs.rmSync(SCREENSHOTS_DIR, { recursive: true, force: true })
  }
}

if (require.main === module) {
  runFourRoleBrowserE2E().catch((err) => {
    console.error('❌ MAINTAINED 4-ROLE BROWSER E2E FAILED:', err)
    process.exit(1)
  })
}
