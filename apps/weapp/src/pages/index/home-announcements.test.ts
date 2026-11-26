import assert from 'node:assert/strict'
import test from 'node:test'

import { buildHomeHeroSlides, tournamentHeroSlides } from './home-announcements.ts'

test('hero slides preserve all 1..N imaged tournament announcements', () => {
  const slides = tournamentHeroSlides([
    { id: 'cup', title: '绿茵杯进行中', body: '半决赛', imageUrl: '/cup.webp' },
    { id: 'semi', title: '半决赛还差一场', body: '2:1', imageUrl: '/semi.webp' },
    { id: 'final', title: '决赛档期已排定', body: '9 月 14 日', imageUrl: '/final.webp' },
    { id: 'extra', title: '第四条公告', body: '全部保留在轮播', imageUrl: '/extra.webp' },
  ])

  assert.deepEqual(
    slides.map((slide) => slide.id),
    ['cup', 'semi', 'final', 'extra'],
  )
})

test('a single imaged tournament announcement stays a 1-slide hero', () => {
  const slides = tournamentHeroSlides([
    { id: 'only', title: '唯一横幅', body: '静态展示', imageUrl: '/only.webp' },
  ])
  assert.deepEqual(
    slides.map((slide) => slide.id),
    ['only'],
  )
})

test('a tournament announcement without an image stays in the hero copy', () => {
  const slides = tournamentHeroSlides([
    { id: 'text', title: '绿茵杯进行中', body: '半决赛', imageUrl: null },
  ])
  assert.equal(slides[0]?.id, 'text')
})

test('imaged tournament announcements are not mixed with imageless ones', () => {
  const slides = tournamentHeroSlides([
    { id: 'photo', title: '绿茵杯进行中', body: '半决赛', imageUrl: '/cup.webp' },
    { id: 'text', title: '无图', body: '不进轮播', imageUrl: null },
  ])
  assert.deepEqual(
    slides.map((slide) => slide.id),
    ['photo'],
  )
})

test('buildHomeHeroSlides never pairs imageless announcements onto fallback photos and prefers imaged announcements', () => {
  const fallback = [
    { src: '/home-1.webp', alt: '图1', title: '11月23日 · 计科杯正式开赛' },
    { src: '/home-2.webp', alt: '图2', title: '默认标题2' },
    { src: '/home-3.webp', alt: '图3', title: '默认标题3' },
  ]
  const imagelessOnly = [
    { id: 'n1', title: '现场照片与比赛片段投稿', body: '正文1', imageUrl: null },
    { id: 'n2', title: '比赛信息与更正', body: '正文2', imageUrl: null },
  ]
  const fallbackSlides = buildHomeHeroSlides([], imagelessOnly, fallback, (u) =>
    u ? `https://cdn${u}` : undefined,
  )
  assert.equal(fallbackSlides.length, 3)
  assert.equal(fallbackSlides[0]?.title, '11月23日 · 计科杯正式开赛')
  assert.equal(fallbackSlides[0]?.post, null)
  assert.equal(fallbackSlides[1]?.post, null)

  const withImagedFallback = buildHomeHeroSlides(
    [],
    [...imagelessOnly, { id: 'n3', title: '有图公告', body: '正文3', imageUrl: '/notice.webp' }],
    fallback,
    (u) => (u ? `https://cdn${u}` : undefined),
  )
  assert.equal(withImagedFallback.length, 1)
  assert.equal(withImagedFallback[0]?.post?.id, 'n3')
  assert.equal(withImagedFallback[0]?.src, 'https://cdn/notice.webp')
})
