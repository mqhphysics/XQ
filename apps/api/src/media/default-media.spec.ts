import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import {
  DEFAULT_COVERS,
  defaultAvatar,
  defaultCover,
  defaultMediaName,
  readDefaultMedia,
} from './default-media'

test('defaults remain distinct per identity and preserve uploaded pictures', () => {
  assert.equal(new Set(Object.values(DEFAULT_COVERS)).size, 3)
  assert.equal(defaultCover('player', null), DEFAULT_COVERS.player)
  assert.equal(
    defaultCover('user', '/api/media-assets/custom/content'),
    '/api/media-assets/custom/content',
  )
  assert.equal(defaultAvatar('user', 'fixed'), defaultAvatar('user', 'fixed'))
  assert.equal(defaultAvatar('player', 'fixed'), null)
  assert.equal(defaultAvatar('user', 'fixed', '/my-photo.webp'), '/my-photo.webp')
})
test('player initials replace legacy illustrations while uploaded photos and user avatars remain', () => {
  for (const kind of ['user', 'player']) {
    const old = `/api/media/defaults/${kind}-avatar-03-v1.webp`
    assert.equal(defaultAvatar('player', 'fixed', old), null)
    assert.equal(defaultAvatar('player', 'fixed', `https://api.example${old}?w=96`), null)
    assert.equal(defaultAvatar('user', 'fixed', old), old)
  }
  assert.equal(
    defaultAvatar('player', 'fixed', '/api/media/avatars/real-photo.webp'),
    '/api/media/avatars/real-photo.webp',
  )
})
test('only explicit default asset names are readable, including every avatar variant', async () => {
  for (const value of [
    '/api/media/defaults/../../secrets',
    '/api/media/defaults/unknown.webp',
    'file:///etc/passwd',
  ])
    assert.equal(defaultMediaName(value), null)
  assert.equal(await readDefaultMedia('../schema.prisma'), null)
  for (const name of [
    'home-prematch-huddle-v1.webp',
    'home-autumn-pitch-v1.webp',
    'home-campus-action-v1.webp',
    'home-team-huddle-v1.webp',
    'home-team-celebration-v1.webp',
  ]) {
    const image = await readDefaultMedia(defaultMediaName(`/api/media/defaults/${name}`)!)
    assert(image)
    const metadata = await sharp(image.body).metadata()
    assert.equal(metadata.format, 'webp')
    assert.ok((metadata.width || 0) >= 720)
  }
  for (const value of Object.values(DEFAULT_COVERS)) {
    const image = await readDefaultMedia(defaultMediaName(value)!)
    assert(image)
    const metadata = await sharp(image.body).metadata()
    assert.equal(metadata.format, 'webp')
    assert.equal(metadata.width, 2240)
    assert.equal(metadata.height, 800)
  }
  for (const name of ['team-leaf-anim-v1.gif', 'team-leaf-still-v1.gif']) {
    const image = await readDefaultMedia(defaultMediaName(`/api/media/defaults/${name}`)!)
    assert(image)
    assert.equal(image.mimeType, 'image/gif')
    assert.equal(image.body.subarray(0, 6).toString('ascii'), 'GIF89a')
  }
  for (let index = 1; index <= 16; index++) {
    const name = `user-avatar-${String(index).padStart(2, '0')}-v1.webp`,
      image = await readDefaultMedia(name)
    assert(image)
    const decoded = await sharp(image.body)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    assert.equal(decoded.info.width, 256)
    assert.equal(decoded.info.height, 256)
    assert.equal(decoded.data[3], 0)
  }
})

test('all three official avatars resolve to distinct square WebP assets', async () => {
  const bodies = new Set<string>()
  for (const name of ['notices', 'matches', 'community']) {
    const image = await readDefaultMedia('official-' + name + '-v3.webp')
    assert(image)
    const { width, height, format } = await sharp(image.body).metadata()
    assert.deepEqual([width, height, format], [384, 384, 'webp'])
    bodies.add(image.body.toString('base64'))
  }
  assert.equal(bodies.size, 3)
})
