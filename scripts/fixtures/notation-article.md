# 記法の一覧 / Every notation

This article shows **everything the parser accepts**, in both languages. 日本語の文章でも**強調「かぎ括弧」。**の直後に文字が続けられます。改行はそのまま
改行になります。

## 見出しと文章

Links open the [documentation](https://zudo-team-posts.zudolab.dev/), addresses like https://example.com/print become links too, and `inline code`, *italic* and ~~struck~~ text sit on the same line.

### 三段目の見出し

本文の幅は長い行でも読みやすいように保ちます。印刷所に送る前に、色と折り目の位置をもう一度確かめてください。

#### Fourth level

> The fold runs straight through the pier.
>
> 折り目は桟橋を通ります。

---

## Lists

- Paper
  - Cream 90 gsm
  - 再生紙 80 gsm
- Ink

1. Print the first proof
2. Check the fold

   折り目が動いていないことを確かめます。

- [x] 色見本を作る
- [ ] Ask the harbour office

## 表

| 用紙 | Weight | 価格 |
| :--- | :---: | ---: |
| 生成り | 90 gsm | 1,200 |
| Newsprint | 55 gsm | 480 |

## Code

```ts title="scripts/fold.ts"
// Move the crease one square east.
export function fold(page: Page, squares = 1): Page {
	const crease = page.crease + squares * 24;
	return { ...page, crease, label: `fold ${crease}` };
}
```

```diff
- const crease = 24;
+ const crease = 48;
```

```
plain text without a language, long enough to scroll sideways on a phone rather than widen the page around it
```

<CodeGroup groupId="pm">
```bash title="pnpm"
pnpm add lowlight
```
```bash title="npm"
npm install lowlight
```
</CodeGroup>

## Notices

:::note
Proofs go out on **Friday**.
:::

:::tip[早く探すには]
`/` を押すと検索欄に移動します。
:::

<Info title="Who can see this">
Everyone in the team.
</Info>

:::warning
雨の日は紙が伸びます。

- 倉庫の湿度を確かめる
:::

:::danger[No undo]
This removes the table:

```sql
DROP TABLE drafts;
```
:::

<Caution>
Stop the press before you change the plate.
</Caution>

## Details and tabs

:::details[印刷の記録]
1. First proof
2. Second proof
:::

<Tabs groupId="paper">
<TabItem label="Cream" value="cream">
生成りの紙では青が*緑*に寄ります。
</TabItem>
<TabItem label="Recycled" value="recycled" default>
Grey stock keeps the blue.

| Ink | Result |
| --- | --- |
| Blue | Good |
</TabItem>
</Tabs>
