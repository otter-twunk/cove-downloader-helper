# Supported sites

The **floating button** setting _Only on supported sites_ shows the Cove button on the hosts in this table and on direct links to media files. `www` and other subdomains count as the same host. Cove also adds the hosts advertised by the downloaders installed on your instance; those are not listed here.

These controls are not limited to this list:

- The toolbar icon opens the side panel.
- Right-click **Send to Cove** and **Add to Cove pool** work on any page or link.
- The keyboard shortcuts work on any page.
- The floating button setting _On every page_ shows the button everywhere.

**Site-styled download buttons** appear only where a layout file matches: Pornhub, XVideos, xHamster, SpankBang, and YouPorn. See [src/layouts/README.md](src/layouts/README.md) to add another site.

Whether a URL actually downloads depends on the downloaders installed in Cove. This page is what the extension treats as a supported site.

## Sites

| Site              | Hosts                                                                                                                                                             | Floating button | Site-styled button | Notes                                                                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Direct media file | Any host. The path ends in `.mp4`, `.webm`, `.mkv`, `.mov`, `.m4v`, `.mp3`, `.m4a`, `.flac`, `.wav`, `.ogg`, `.opus`, `.jpg`, `.jpeg`, `.png`, `.gif`, or `.webp` | Yes             | No                 |                                                                                                                                         |
| Literotica        | `literotica.com`                                                                                                                                                  | Yes             | No                 | Text pages prefer the text downloader                                                                                                   |
| Soundgasm         | `soundgasm.net`                                                                                                                                                   | Yes             | No                 | Audio pages prefer audio                                                                                                                |
| Whyp              | `whyp.it`                                                                                                                                                         | Yes             | No                 | Audio pages prefer audio                                                                                                                |
| Reddit            | `reddit.com`, `redd.it`                                                                                                                                           | Yes             | No                 |                                                                                                                                         |
| RedGifs           | `redgifs.com`, `redgif.com`                                                                                                                                       | Yes             | No                 |                                                                                                                                         |
| YouTube           | `youtube.com`, `youtu.be`, `youtube-nocookie.com`                                                                                                                 | Yes             | No                 |                                                                                                                                         |
| Vimeo             | `vimeo.com`                                                                                                                                                       | Yes             | No                 |                                                                                                                                         |
| Twitch            | `twitch.tv`                                                                                                                                                       | Yes             | No                 |                                                                                                                                         |
| TikTok            | `tiktok.com`                                                                                                                                                      | Yes             | No                 |                                                                                                                                         |
| Instagram         | `instagram.com`                                                                                                                                                   | Yes             | No                 |                                                                                                                                         |
| X                 | `x.com`, `twitter.com`                                                                                                                                            | Yes             | No                 |                                                                                                                                         |
| Facebook          | `facebook.com`, `fb.watch`                                                                                                                                        | Yes             | No                 |                                                                                                                                         |
| Dailymotion       | `dailymotion.com`                                                                                                                                                 | Yes             | No                 |                                                                                                                                         |
| SoundCloud        | `soundcloud.com`                                                                                                                                                  | Yes             | No                 |                                                                                                                                         |
| Bandcamp          | `bandcamp.com`                                                                                                                                                    | Yes             | No                 |                                                                                                                                         |
| Rumble            | `rumble.com`                                                                                                                                                      | Yes             | No                 |                                                                                                                                         |
| BitChute          | `bitchute.com`                                                                                                                                                    | Yes             | No                 |                                                                                                                                         |
| Odysee            | `odysee.com`                                                                                                                                                      | Yes             | No                 |                                                                                                                                         |
| Niconico          | `nicovideo.jp`                                                                                                                                                    | Yes             | No                 |                                                                                                                                         |
| Bilibili          | `bilibili.com`                                                                                                                                                    | Yes             | No                 |                                                                                                                                         |
| Streamable        | `streamable.com`                                                                                                                                                  | Yes             | No                 |                                                                                                                                         |
| Imgur             | `imgur.com`                                                                                                                                                       | Yes             | No                 |                                                                                                                                         |
| Pornhub           | `pornhub.com`                                                                                                                                                     | Yes             | Yes                | Video, photo, and gif pages. See below.                                                                                                 |
| XVideos           | `xvideos.com`                                                                                                                                                     | Yes             | Yes                | Watch pages. The site download button is replaced. See below.                                                                           |
| XNXX              | `xnxx.com`                                                                                                                                                        | Yes             | No                 |                                                                                                                                         |
| xHamster          | `xhamster.com`                                                                                                                                                    | Yes             | Yes                | Watch pages. See below.                                                                                                                 |
| SpankBang         | `spankbang.com`                                                                                                                                                   | Yes             | Yes                | Watch pages, in the Subscribe row. See below.                                                                                           |
| Eporner           | `eporner.com`                                                                                                                                                     | Yes             | No                 |                                                                                                                                         |
| YouPorn           | `youporn.com`                                                                                                                                                     | Yes             | Yes                | Watch pages. See below.                                                                                                                 |
| RedTube           | `redtube.com`                                                                                                                                                     | Yes             | No                 |                                                                                                                                         |
| TNAFlix           | `tnaflix.com`                                                                                                                                                     | Yes             | No                 |                                                                                                                                         |
| Motherless        | `motherless.com`                                                                                                                                                  | Yes             | No                 |                                                                                                                                         |
| Erome             | `erome.com`                                                                                                                                                       | Yes             | No                 | Hover an album thumbnail for a Cove icon that opens the video picker in the panel. On an album page, the floating button does the same. |

## Pornhub stylized button

Turn on **Site-styled download buttons**. These pages get a button. An image click stays unsent when Cove has no image downloader for that URL.

| Page     | Path              | Button                             | Sends |
| -------- | ----------------- | ---------------------------------- | ----- |
| Video    | `/view_video.php` | Download pill after Subscribe      | Video |
| Photo    | `/photo`          | Icon in the rating bar             | Image |
| Album    | `/photo`          | Download button on the album block | Image |
| Gif      | `/gif`            | Icon in the voting bar             | Image |
| Gif grid | `/gif`            | Icon on each gif block             | Image |

`path` is a prefix, so `/photo` also matches `/photos` and `/gif` also matches `/gifs`. `/album/...` does not match.

## XVideos stylized button

Turn on **Site-styled download buttons**. A watch page whose path starts with `/video.` hides the site download button and puts the Cove button in that slot. The button has no backing color. The icon uses the same gray as the other action icons. The label is black in light mode and white in dark mode.

| Page  | Path      | Button                            | Sends |
| ----- | --------- | --------------------------------- | ----- |
| Watch | `/video.` | Replaces the site download button | Video |

## xHamster stylized button

Turn on **Site-styled download buttons**. A watch page whose path starts with `/videos/` gets a Download button in the action row, after the flag. The button uses the same dark fill and light icon as the other controls in that row. The flag stays. Download sends the player stream from that open page when the page has one, and uses the watch page as the referer.

| Page  | Path       | Button                  | Sends |
| ----- | ---------- | ----------------------- | ----- |
| Watch | `/videos/` | Download after the flag | Video |

## SpankBang stylized button

Turn on **Site-styled download buttons**. A watch page adds Download in the Subscribe and Message row, immediately before Subscribe. Subscribe and Message stay on that line and move over to make room. Download uses the same gold fill and dark label as Subscribe, and it keeps their height as the window changes. On a narrow window, when that row stacks, Download stretches to the same width.

A watch URL starts with the video id, as in `/iavy/video/...`, so the layout path is `/`. The button is added only when that page has the Subscribe control. Home, search, and profile pages do not.

| Page  | Path | Button                    | Sends |
| ----- | ---- | ------------------------- | ----- |
| Watch | `/`  | Download before Subscribe | Video |

## YouPorn stylized button

Turn on **Site-styled download buttons**. A watch page gets an icon-only button in the action row, in the space after Flag. The button has no backing color. The icon uses the same gray as Favorite, Add to collection, Share, and Flag.

| Page  | Path     | Button          | Sends |
| ----- | -------- | --------------- | ----- |
| Watch | `/watch` | Icon after Flag | Video |

## Session push sites

When the active tab is on one of these HTTPS sites (non-incognito), the Download panel offers **Share this site's session with Cove** (Protocol v2) to share case-sensitive allowlisted functional/consent cookies (isolated by `storeId` and `partitionKey`) and the active tab's `User-Agent` with Cove's `BatchDownloader` session vault (`optional_permissions: ["cookies"]`, exact active-origin permission, explicit click only), along with **Test session** and **Clear** controls:

| Site            | `siteKey`         | Hosts                             |
| --------------- | ----------------- | --------------------------------- |
| BoyfriendTV     | `boyfriend.tv`    | `boyfriend.tv`, `boyfriendtv.com` |
| ThisVid         | `thisvid.com`     | `thisvid.com`                     |
| X / Twitter     | `x.com`           | `x.com`, `twitter.com`            |
| JustTheGays.tv  | `justthegays.tv`  | `justthegays.tv`                  |
| JustTheGays.com | `justthegays.com` | `justthegays.com`                 |
| Gay0Day         | `gay0day.com`     | `gay0day.com`                     |
| GayFappy        | `gayfappy.com`    | `gayfappy.com`                    |
| GayPornTube     | `gayporntube.com` | `gayporntube.com`                 |
