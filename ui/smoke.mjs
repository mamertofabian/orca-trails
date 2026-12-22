import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { readFile } from 'node:fs/promises'

// Run the same local bundle that ships. Never connect to a running Orca host.
const manifest = JSON.parse(await readFile('../orca-plugin.json', 'utf8'))
assert.equal(manifest.contributes.panels.length, 1)
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
})
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 850 } })
  page.setDefaultTimeout(3000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.route('**/*', (route) => {
    if (route.request().url().startsWith('file:')) return route.continue()
    errors.push(route.request().url())
    return route.abort()
  })
  await page.addInitScript(() => {
    const sessions = ['Plan offline downloads', 'Cache tiles', 'Design the guide'].map(
      (title, i) => ({
        id: String(i),
        paneKey: 'structured-agent-session-' + i + ':group',
        agent: i === 2 ? 'claude' : 'codex',
        title,
        titleSource: 'automatic',
        orcaTabTitle: i === 0 ? '12345678901234567890123 hidden suffix' : title,
        project: i === 2 ? 'Beacon' : 'Atlas',
        branch: i ? 'feat/cache' : 'main',
        state: i === 0 ? 'waiting' : 'working',
        updatedAt: Date.now() - (i === 2 ? 5 * 3600000 : 60000 * (1 + i)),
        last: '## Ready',
        workspace: 'Demo',
        workspaceId: 'w',
        forkItemId: i === 1 ? 'reply' : undefined,
      }),
    )
    if (location.hash === '#grouped') {
      sessions.push({ ...sessions[1], id: '3', paneKey: 'tab:leaf', title: 'Second run', originalTitle: sessions[1].title })
    }
    const trail = {
      visits: [{ id: '0', at: Date.now() }],
      links: [{ parent: '0', child: '1', fork: true }],
      pins: [],
      marks: { 1: { tags: ['Review later', 'Audio', 'Archived', 'Blocked'] }, 0: { bookmarks: [{ itemId: 'reply', name: 'Cache policy', savedAt: 1 }] } },
    }
    if (location.hash === '#grouped') delete trail.marks[1]
    if (location.hash === '#resume') {
      sessions.splice(0, 2)
      Object.assign(sessions[0], { state: 'history', nativeId: 'demo' })
      delete sessions[0].paneKey
      trail.pins = ['2']
      trail.visits = [{ id: '2', at: Date.now() }]
      trail.marks = {}
      trail.links = []
    }
    if (location.hash === '#finished') {
      for (let i = 3; i < 9; i++) {
        sessions.push({ ...sessions[2], id: String(i), title: 'Finished ' + i, state: 'done' })
      }
    }
    if (location.hash === '#tag-groups') {
      trail.pins = ['0']
      trail.marks[2] = { tags: ['audio'] }
    }
    if (location.hash === '#sections') {
      trail.marks[0].star = true
      trail.pins.push('1')
      sessions[2].state = 'done'
    }
    window.calls = []
    const on = (event, handler) => {
      if (event === 'trails.modelChanged') window.changeServer = (url) => handler({ url })
      if (event === 'agent.status.changed') window.refreshSessions = handler
      if (event === 'trails.focus') window.focusSession = (id) => handler({ id })
      return { dispose() {} }
    }
    window.orca = {
      on,
      storage: {
        get: async (key) => JSON.parse(sessionStorage.getItem(key) ?? 'null'),
        set: async (key, value) => sessionStorage.setItem(key, JSON.stringify(value)),
      },
      plugin: {
        on,
        async request(name, input) {
          window.calls.push([name, input])
          if (location.hash === '#remote') {
            if (name === 'trails.environment') {
              window.containerEnabled = input.enabled
              return { saved: true }
            }
            if (name === 'trails.list') {
              const enabled = !!window.containerEnabled
              const remote = { ...sessions[1], id: 'remote-1', remoteHost: 'Apple Container',
                workspaceId: 'remote-workspace', paneKey: undefined, title: 'Container task' }
              return { sessions: enabled ? [...sessions, remote] : sessions, trail, warnings: [],
                environments: [{ id: 'box', name: 'Apple Container', enabled }] }
            }
          }
          if (name === 'trails.list')
            return { sessions, trail, activeId: location.hash === '#guide' ? '1' : '0', tools: ['codex', 'claude'], warnings: [] }
          if (name === 'trails.open' && location.hash === '#guide') {
            return { opened: true, exact: false, guide: { pane: 'Right', position: 3, total: 4, title: 'Native title' } }
          }
          if (name === 'trails.open' && location.hash === '#resume') return { opened: true }
          if (name === 'trails.model') {
            if (input.url === 'https://offline.example') throw Error('Model offline')
            return { url: new URL(input.url).origin + '/v1/chat/completions',
              modelName: input.modelName, hasKey: Boolean(input.apiKey || input.reuseKey) }
          }
          if (name === 'trails.edit') {
            if (input.action === 'pin') {
              trail.pins = trail.pins.includes(input.id)
                ? trail.pins.filter((id) => id !== input.id)
                : [...trail.pins, input.id]
            }
            if (input.action === 'annotate') {
              if (!input.tags.length && !input.note && window.rejectClear) {
                window.rejectClear = false
                throw Error('Could not clear annotations')
              }
              if (input.tags.includes('invalid')) throw Error('Invalid test tag')
              trail.marks[input.id] = {
                ...trail.marks[input.id],
                tags: input.tags,
                note: input.note.trim(),
              }
            }
            return trail
          }
          if (name === 'trails.brief') return { insights: [] }
          if (name === 'trails.response')
            return {
              text: '## Cache policy\n\n**Offline** maps\n\n- Trail\n\n<img src="https://invalid.example/track">\n\n![bad](https://invalid.example/track)',
              limited: false,
            }
          throw Error('Unexpected request ' + name)
        },
      },
    }
  })
  await page.goto(new URL('../' + manifest.contributes.panels[0].entry, import.meta.url).href)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = async (name) => button(name).click()
  const checkWidth = async () =>
    assert.equal(
      await page.evaluate(
        () =>
          document.querySelector('#panel').scrollWidth >
          document.querySelector('#panel').clientWidth,
      ),
      false,
    )
  await page.getByText('Needs you', { exact: true }).waitFor()
  await checkWidth()
  const combined = '12345678901234567890123… — Plan offline downloads'
  const checkTitle = async () => assert.ok(await page.getByText(combined).first().isVisible())
  await checkTitle()
  assert.equal(await page.getByText('Cache tiles — Cache tiles').count(), 0)
  const active = page.locator('.session-row [aria-current="true"]')
  const positions = () => page.locator('.session-row').evaluateAll((rows) =>
    rows.map((row) => row.getBoundingClientRect().top),
  )
  const checkTint = async (element) => {
    const style = await element.evaluate((el) => {
      const { backgroundColor, boxShadow } = getComputedStyle(el)
      const outer = el.getBoundingClientRect()
      const inner = el.firstElementChild.getBoundingClientRect()
      const insets = [inner.left - outer.left, outer.right - inner.right]
      return { backgroundColor, boxShadow, insets }
    })
    assert.notEqual(style.backgroundColor, 'rgba(0, 0, 0, 0)')
    assert.equal(style.boxShadow, 'none')
    assert.deepEqual(style.insets, [4, 4])
  }
  const before = await positions()
  assert.equal(await active.count(), 1)
  assert.ok((await active.innerText()).includes(combined))
  await checkTint(page.locator('.session-row').filter({ has: page.locator('[aria-current="true"]') }))
  await page.evaluate(() => window.focusSession('1'))
  assert.equal(await active.count(), 1)
  assert.match(await active.innerText(), /Cache tiles[\s\S]*Active/)
  assert.deepEqual(await positions(), before)
  await page.evaluate(() => window.focusSession(null))
  assert.equal(await active.count(), 0)
  assert.deepEqual(await positions(), before)
  const tags = page.getByLabel('Tags', { exact: true })
  const note = page.getByLabel('Note', { exact: true })
  const focused = async (field) =>
    assert.ok(await field.evaluate((el) => el === document.activeElement))
  const editFirst = async (name) => {
    const action = page.getByRole('button', { name, exact: true }).first()
    await action.hover()
    await action.click()
  }
  const firstActions = page.locator('.session-row .annotation-actions').first()
  const opacity = () => firstActions.evaluate((el) => getComputedStyle(el).opacity)
  assert.equal(await opacity(), '0')
  await firstActions.getByRole('button').first().focus()
  assert.equal(await opacity(), '1')
  await page.mouse.move(0, 0)
  await editFirst('Edit tags')
  await focused(tags)
  const fullSet = Array.from({ length: 16 }, (_, i) => 'tag' + i)
  await tags.fill([...fullSet, 'arc'].join(', '))
  assert.equal(await page.getByRole('listbox', { name: 'Tag suggestions' }).count(), 0)
  await tags.fill([...fullSet.slice(1), 'arc'].join(', '))
  assert.equal(await page.getByRole('option', { name: 'Archived', exact: true }).count(), 1)
  await tags.fill('audio, #re')
  const suggestions = page.getByRole('listbox', { name: 'Tag suggestions' })
  assert.deepEqual(await suggestions.getByRole('option').allTextContents(), ['Review later', 'review'])
  await tags.press('ArrowDown')
  await tags.press('Enter')
  assert.equal(await tags.inputValue(), 'audio, Review later')
  await focused(tags)
  await tags.fill('audio, a, other')
  await tags.press('Home')
  for (let i = 0; i < 8; i++) await tags.press('ArrowRight')
  await suggestions.getByRole('option', { name: 'Archived', exact: true }).click()
  assert.equal(await tags.inputValue(), 'audio, Archived, other')
  await focused(tags)
  await tags.fill('audio, ')
  const offered = await suggestions.getByRole('option').allTextContents()
  assert.deepEqual(offered.slice(0, 3), ['Archived', 'Blocked', 'Review later'])
  assert.ok(!offered.includes('Audio') && !offered.includes('blocked'))
  await tags.press('Escape')
  assert.equal(await suggestions.count(), 0)
  await focused(tags)
  await tags.fill('review, draft')
  await tags.press('Enter')
  await click('#review #draft')
  await focused(tags)
  await tags.fill('invalid')
  await click('Save')
  await page.getByText('Invalid test tag').first().waitFor()
  await note.focus()
  await editFirst('Edit tags')
  await focused(tags)
  assert.ok(await page.getByText('Invalid test tag').first().isVisible())
  assert.equal(await tags.inputValue(), 'invalid')
  await tags.fill('revised')
  assert.equal(await page.getByText('Invalid test tag').count(), 0)
  await tags.press('Escape')
  await editFirst('Edit note')
  await focused(note)
  // Changing only hidden lines must leave the rendered preview identical.
  const preview = page.locator('.session-row .annotation-previews button[title="Edit note"]').first()
  async function previewNote(value) {
    await note.fill(value)
    await note.press('Control+Enter')
    await page.mouse.move(0, 0)
    assert.equal(await preview.locator('svg[aria-hidden=true]').count(), 1)
    const pixels = await preview.screenshot()
    await preview.click()
    assert.equal(await note.inputValue(), value)
    return pixels
  }
  const multiline = (second) => 'Remember\n' + second + '\nA longer line to keep both previews the same width'
  const firstPreview = await previewNote(multiline('MMMMMMMMMMMMMMMM'))
  const secondPreview = await previewNote(multiline('________________'))
  assert.ok(firstPreview.equals(secondPreview), 'Second line leaked into the note preview')
  await note.fill('Remember')
  await note.press('Enter')
  await note.press('Control+Enter')
  await click('Remember')
  await focused(note)
  await note.fill('discard')
  await note.press('Escape')
  await checkWidth()
  for (const tab of ['Find', 'Visits', 'Outline', 'Map']) {
    await click(tab)
    if (tab === 'Map') await page.locator('.node[data-id="0"]').click()
    assert.equal(await button('Clear tags and note').count(), 0)
    await click('#review #draft')
    await focused(tags)
    await tags.fill('review, draft, au')
    assert.equal(await suggestions.getByRole('option').count(), 1)
    await tags.press('ArrowDown')
    await tags.press('Tab')
    assert.equal(await tags.inputValue(), 'review, draft, Audio')
    await tags.fill('review, draft')
    await click('Clear tags and note')
    assert.equal(await tags.isDisabled(), true)
    await click('Cancel')
    assert.equal(await tags.isEnabled(), true)
    await checkWidth()
    assert.equal(
      await note.evaluate((el) => el.parentElement.scrollWidth <= el.parentElement.clientWidth),
      true,
    )
    assert.equal(await note.inputValue(), 'Remember')
    await note.fill('Changed from ' + tab)
    await click('Save')
    await click('Changed from ' + tab)
    await focused(note)
    await note.fill('Remember')
    await note.press('Control+Enter')
    await checkWidth()
  }
  await click('Now')
  await click('Remember')
  await click('Cancel')
  assert.ok(
    (await page.evaluate(() => window.calls)).every(
      ([name, input]) =>
        name === 'trails.list' ||
        (name === 'trails.edit' && input.action === 'annotate' && input.id === '0'),
    ),
  )
  const start = await button('Map').boundingBox()
  await click('Map')
  assert.deepEqual(await button('Map').boundingBox(), start)
  assert.equal(await page.locator('#world .node').count(), 3)
  assert.equal(
    await page
      .locator('.node')
      .first()
      .evaluate((el) => el.offsetWidth),
    196,
  )
  assert.equal(await page.locator('.node[data-id="0"] strong').textContent(), combined)
  const older = page.locator('.node[data-id="2"] small')
  assert.match(await older.textContent(), /^[A-Z][a-z]+ \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M · claude/)
  await page.selectOption('#project', 'Atlas')
  await click('Fit')
  await click('Zoom in')
  const transform = () => page.locator('#world').evaluate((el) => el.style.transform)
  const beforePan = await transform()
  const rect = await page.locator('#view').boundingBox()
  await page.mouse.move(rect.x + 8, rect.y + 10)
  await page.mouse.down()
  await page.mouse.move(rect.x + 21, rect.y + 24, { steps: 3 })
  await page.mouse.up()
  const zoom = await transform()
  assert.notEqual(zoom, beforePan)
  await page.locator('.fork-point').click()
  await page.locator('.markdown strong').waitFor()
  assert.equal(await page.locator('.markdown strong').textContent(), 'Offline')
  assert.equal(await page.locator('.markdown img').count(), 0)
  await click('← Back')
  assert.equal(await transform(), zoom)
  await click('Details')
  await page.getByText('Last reply', { exact: true }).waitFor()
  await click('← Back')
  assert.equal(await transform(), zoom)
  await click('Link continuation')
  await click('Cancel')
  assert.equal(await transform(), zoom)
  await click('Find')
  await page.getByLabel('Search', { exact: true }).fill('hidden suffix')
  await checkTitle()
  await page.getByLabel('Search', { exact: true }).fill('Guide')
  assert.equal(await page.locator('.list .entry').count(), 1)
  await page.getByLabel('Search', { exact: true }).fill('')
  for (const label of ['Visits', 'Outline', 'Now', 'Map']) {
    await click(label)
    if (label === 'Visits') await checkTitle()
    if (label === 'Outline') {
      assert.ok((await page.locator('#panel').innerText()).includes(combined))
      await page.getByText(/Browse by project and workspace/).click()
      const tree = page.locator('ul[aria-label="Project sessions"]')
      const group = tree.locator('.entry').first()
      await group.click()
      const child = tree.locator('ul .entry').first()
      assert.equal(await child.isVisible(), true)
      await group.press('ArrowDown')
      assert.ok(await child.evaluate((el) => el === document.activeElement))
      await page.keyboard.press('ArrowLeft')
      assert.ok(await group.evaluate((el) => el === document.activeElement))
      await group.press('ArrowLeft')
      assert.equal(await child.isVisible(), false)
      await group.press('ArrowRight')
      assert.equal(await child.isVisible(), true)
      await group.press('ArrowRight')
      assert.ok(await child.evaluate((el) => el === document.activeElement))
    }
    await checkWidth()
  }
  assert.equal(await page.inputValue('#project'), 'Atlas')
  assert.equal(await transform(), zoom)
  await click('Tools')
  await page.getByText('Visible tools', { exact: true }).waitFor()
  const server = page.getByLabel('Model URL', { exact: true })
  const local = 'http://127.0.0.1:1234/v1/chat/completions'
  const remote = 'https://desktop.example.ts.net:9443/v1'
  assert.equal(await server.inputValue(), local)
  await server.fill('https://offline.example')
  await click('Test connection')
  await page.getByText('Model offline', { exact: true }).waitFor()
  await server.fill(remote)
  await click('Test connection')
  await page.getByText('Connection successful.', { exact: true }).waitFor()
  assert.equal(await button('Save settings').isEnabled(), true)
  await click('Save settings')
  await page.getByText('Model settings saved.', { exact: true }).waitFor()
  await checkWidth()
  await click('Done')
  await click('Tools')
  assert.equal(await server.inputValue(), remote + '/chat/completions')
  const key = page.getByLabel('API key (optional)', { exact: true })
  const model = page.getByLabel('Model ID (optional)', { exact: true })
  assert.equal(await key.getAttribute('type'), 'password')
  await model.fill('demo/chat')
  await key.fill('demo-token')
  await click('Save settings')
  await page.getByText('API key saved', { exact: true }).waitFor()
  assert.equal(await key.inputValue(), '')
  assert.equal(await model.inputValue(), 'demo/chat')
  await key.fill('replacement-token')
  await server.fill('https://another.example')
  assert.equal(await key.inputValue(), '')
  await click('Done')
  await click('Tools')
  await click('Remove saved key')
  await click('Save settings')
  await page.getByText('Model settings saved.', { exact: true }).waitFor()
  assert.equal(await button('Remove saved key').count(), 0)
  const other = 'https://other.example/v1/chat/completions'
  await page.evaluate((url) => window.changeServer(url), other)
  assert.equal(await server.inputValue(), other)
  await click('Use localhost')
  assert.equal(await server.inputValue(), local)
  await click('Save settings')
  await page.getByText('Model settings saved.', { exact: true }).waitFor()
  await click('Done')
  assert.equal(await transform(), zoom)
  await click('Now')
  await page.getByRole('button', { name: 'Details' }).first().click()
  assert.equal(await page.locator('.card .text').filter({ hasText: 'Remember' }).locator('svg').count(), 1)
  await click('Edit tags & note')
  await tags.fill('arc')
  await suggestions.getByRole('option', { name: 'Archived' }).click()
  assert.equal(await tags.inputValue(), 'Archived')
  await click('Cancel')
  await click('Explore on map')
  await page.locator('.node[aria-pressed=true]').waitFor()
  assert.equal(await page.locator('.node[aria-pressed=true]').getAttribute('data-id'), '0')
  await page.evaluate(() => (document.documentElement.className = 'light'))
  await page.setViewportSize({ width: 320, height: 720 })
  await checkWidth()
  await click('Now')
  await click('Remember')
  await checkWidth()
  await note.fill('Keep draft')
  await click('Clear tags and note')
  await page.getByText(/unsaved/i).first().waitFor()
  await checkWidth()
  await click('Cancel')
  assert.equal(await note.inputValue(), 'Keep draft')
  await page.evaluate(() => (window.rejectClear = true))
  await click('Clear tags and note')
  await click('Clear both')
  await page.getByText('Could not clear annotations').waitFor()
  await click('Cancel')
  assert.equal(await note.inputValue(), 'Keep draft')
  await note.press('Escape')
  assert.equal(await button('Clear tags and note').count(), 0)
  await click('Remember')
  await click('Clear tags and note')
  await click('Clear both')
  assert.equal(await button('Remember').count(), 0)
  assert.equal(await button('#review #draft').count(), 0)
  assert.equal(await button('Clear tags and note').count(), 0)
  const firstRow = page.locator('.session-row').first()
  const star = firstRow.getByTitle('Star session')
  const pin = firstRow.getByRole('button', { name: 'Pin session', exact: true })
  assert.equal(await pin.count(), 1)
  assert.ok(await star.isVisible())
  await pin.click()
  await page.getByText('Pinned', { exact: true }).waitFor()
  assert.equal(await button('Unpin session').count(), 2)
  const pinned = button('Unpin session').first()
  assert.equal(await pinned.getAttribute('aria-pressed'), 'true')
  assert.notEqual(await pinned.locator('svg').evaluate((el) => getComputedStyle(el).fill), 'none')
  assert.ok(await star.isVisible())
  await checkWidth()
  await click('Visits')
  await click('Unpin session')
  await click('Now')
  assert.equal(await button('Unpin session').count(), 0)
  await click('Find')
  await button('Pin session').first().click()
  await click('Map')
  await page.locator('.node[data-id="0"]').click()
  await click('Unpin')
  await button('Pin').waitFor()
  await click('Now')
  assert.equal(await page.getByText('Pinned', { exact: true }).count(), 0)
  await page.getByLabel('Hold order').check()
  await click('Map')
  await click('Now')
  assert.equal(await page.getByLabel('Hold order').isChecked(), true)
  const calls = await page.evaluate(() => window.calls)
  assert.equal(calls.filter(([name]) => name === 'trails.list').length, 1)
  assert.ok(!calls.some(([name]) => ['trails.open', 'trails.navigate'].includes(name)))
  assert.deepEqual(calls.find(([name]) => name === 'trails.response')[1], {
    id: '0',
    itemId: 'reply',
  })
  assert.equal(await page.locator('#failure').textContent(), '')
  await page.goto('about:blank')
  await page.goto(new URL('../' + manifest.contributes.panels[0].entry + '#grouped', import.meta.url).href)
  const group = page.getByRole('button', { name: /2 runs · Cache tiles/ })
  await group.waitFor()
  await page.evaluate(() => window.focusSession('3'))
  assert.equal(await group.getAttribute('aria-expanded'), 'false')
  await checkTint(page.locator('.active-runs > .disclosure'))
  await group.click()
  assert.match(await active.innerText(), /Second run/)
  await page.evaluate(() => window.focusSession('1'))
  assert.equal(await group.getAttribute('aria-expanded'), 'true')
  assert.match(await active.innerText(), /Cache tiles/)
  await editFirst('Edit tags')
  const presets = await suggestions.getByRole('option').allTextContents()
  assert.ok(presets.includes('urgent') && presets.includes('blocked'))
  await tags.fill('custom, #fo')
  await suggestions.getByRole('option', { name: 'follow-up' }).click()
  assert.equal(await tags.inputValue(), 'custom, follow-up')
  await tags.press('Enter')
  await button('#custom #follow-up').waitFor()
  await page.goto('about:blank')
  await page.goto(new URL('../' + manifest.contributes.panels[0].entry + '#sections', import.meta.url).href)
  const sections = ['Starred', 'Pinned', 'Finished']
  const section = (name) => page.getByRole('button', { name: new RegExp('^' + name + ' ') })
  await page.getByText('Working', { exact: true }).waitFor()
  const rowCount = () => page.locator('.session-row').count()
  assert.equal(await rowCount(), 5)
  for (const [index, name] of sections.entries()) {
    const toggle = section(name)
    assert.equal(await toggle.count(), 1)
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
    await toggle.click()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    assert.equal(await toggle.locator('.badge').innerText(), '1')
    assert.equal(await rowCount(), 4 - index)
  }
  await click('Find')
  await click('Now')
  assert.equal(await rowCount(), 2)
  await section('Pinned').press('Enter')
  assert.equal(await rowCount(), 3)
  await page.reload()
  await section('Finished').waitFor()
  assert.equal(await rowCount(), 3)
  assert.equal(await section('Pinned').getAttribute('aria-expanded'), 'true')
  await section('Finished').click()
  await section('Starred').click()
  assert.equal(await rowCount(), 5)
  await checkWidth()
  await page.goto('about:blank')
  await page.goto(new URL('../' + manifest.contributes.panels[0].entry + '#finished', import.meta.url).href)
  await section('Finished').waitFor()
  assert.equal(await rowCount(), 8)
  await click('Show more')
  assert.equal(await rowCount(), 9)
  await section('Finished').click()
  assert.equal(await rowCount(), 3)
  await section('Finished').click()
  assert.equal(await rowCount(), 9)
  assert.equal(await button('Resume').count(), 0)
  await page.goto('about:blank')
  await page.goto(new URL('../' + manifest.contributes.panels[0].entry + '#resume', import.meta.url).href)
  await page.setViewportSize({ width: 320, height: 720 })
  for (const tab of ['Now', 'Find', 'Visits', 'Outline', 'Map']) {
    await click(tab)
    if (tab === 'Map') await page.locator('.node[data-id="2"]').click()
    const resume = button(['Map', 'Outline'].includes(tab) ? 'Resume in terminal' : 'Resume')
    await resume.waitFor()
    await checkWidth()
    await resume.click()
  }
  assert.deepEqual(
    await page.evaluate(() => window.calls.filter(([name]) => name === 'trails.open')),
    Array(5).fill(['trails.open', { id: '2', resume: true }]),
  )
  await page.goto('about:blank')
  await page.goto(new URL('../' + manifest.contributes.panels[0].entry + '#tag-groups', import.meta.url).href)
  const tagPicker = page.getByRole('button', { name: /^Tag groups/ })
  const tagChoice = (name) => page.getByRole('checkbox', { name: '#' + name, exact: true })
  await click('Tools')
  await tagPicker.click()
  await tagChoice('Audio').check()
  await tagChoice('urgent').check()
  await click('Done')
  const audioGroup = section('#Audio')
  const urgentGroup = section('#urgent')
  assert.equal(await audioGroup.locator('.badge').innerText(), '2')
  assert.equal(await urgentGroup.count(), 0)
  const top = async (locator) => (await locator.boundingBox()).y
  assert.ok(await top(section('Pinned')) < await top(audioGroup))
  assert.ok(await top(audioGroup) < await top(page.getByText('Needs you', { exact: true })))
  await audioGroup.click()
  await page.reload()
  await audioGroup.waitFor()
  assert.equal(await audioGroup.getAttribute('aria-expanded'), 'false')
  await audioGroup.click()
  const audioRows = page.locator('.disclosure').filter({ has: audioGroup })
  await audioRows.getByTitle('Edit tags').first().click()
  await tags.fill('urgent')
  await tags.press('Enter')
  assert.equal(await audioGroup.locator('.badge').innerText(), '1')
  assert.equal(await urgentGroup.locator('.badge').innerText(), '1')
  await checkWidth()
  await click('Tools')
  await tagPicker.click()
  await tagChoice('urgent').uncheck()
  await click('Done')
  assert.equal(await urgentGroup.count(), 0)
  assert.equal(await button('#urgent').count(), 1)
  await page.goto('about:blank')
  await page.goto(new URL('../' + manifest.contributes.panels[0].entry + '#guide', import.meta.url).href)
  const cacheRow = page.locator('.session-row').filter({ hasText: 'Cache tiles' }).first()
  await cacheRow.waitFor()
  // Simulate the last poll still pointing at a tab the user just left.
  await page.evaluate(() => window.focusSession('1'))
  const initialRows = await positions()
  await cacheRow.locator('.entry').click()
  const guide = page.locator('.tab-guide')
  await guide.waitFor()
  assert.equal((await guide.boundingBox()).y, 10)
  assert.match(await guide.innerText(), /Right pane · Tab 3 of 4/)
  assert.match(await guide.innerText(), /Native title/)
  assert.equal(await guide.locator('.bg-accent').count(), 1)
  assert.ok(await guide.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(rect.x + 15, rect.y + 15))
  }))
  assert.deepEqual(await positions(), initialRows)
  // The guide temporarily covers the header. A background refresh must not dismiss it.
  await page.evaluate(() => window.refreshSessions())
  await page.waitForFunction(() => window.calls.filter(([name]) => name === 'trails.list').length === 2)
  assert.equal(await guide.count(), 1)
  await page.evaluate(() => window.focusSession('1'))
  assert.equal(await guide.count(), 0)
  await cacheRow.locator('.entry').click()
  await guide.getByTitle('Close tab guide').click()
  await click('Refresh')
  await button('Refresh').waitFor()
  assert.equal(await guide.count(), 0)
  assert.ok(!(await page.evaluate(() => window.calls)).some(([name]) => name === 'trails.edit'))
  await page.goto('about:blank')
  await page.goto(new URL('../' + manifest.contributes.panels[0].entry + '#remote', import.meta.url).href)
  await click('Tools')
  await page.getByRole('button', { name: /^Paired servers/ }).click()
  await page.getByLabel('Apple Container').check()
  await click('Done')
  await page.getByText(/Remote · Apple Container/).waitFor()
  await click('Find')
  await page.getByLabel('Search', { exact: true }).fill('apple container')
  assert.equal(await rowCount(), 1)
  await checkWidth()
  await click('Details')
  assert.equal(await button('New related chat').count(), 0)
  assert.equal(await button('Check Git changes').count(), 0)
  assert.equal(await button('Resume in terminal').count(), 0)
  assert.equal(await button('Open workspace').count(), 1)
  assert.deepEqual(errors, [])
  console.log('Sidebar navigation, inline annotations, filters, map, bookmarks and Markdown passed')
} finally {
  await browser.close()
}
