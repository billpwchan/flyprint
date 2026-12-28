<div align="center">
  <img src="docs/assets/mark.svg" width="76" alt="" />
  <h1>航迹</h1>
  <p><strong>把飞过的每一班，画在地球上。</strong><br />哪一班都能再飞一遍，还能存成视频。下一班的登机口和晚点，实时更新。</p>
  <p><a href="https://flyprint.org/?hl=zh-Hans&amp;ref=gh-readme-zh"><strong>打开 flyprint.org</strong></a> · <a href="#自己查任何一班飞机">公开的航班数据</a> · <a href="HOW.zh-CN.md">怎么做的</a> · <a href="README.md">English</a></p>
</div>

<p align="center"><a href="https://flyprint.org/?hl=zh-Hans&amp;ref=gh-readme-zh"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/overview.webp" /><img src="docs/assets/hero-zh.webp" width="960" alt="flyprint.org 的首页：地球入夜，城市亮起，十年的 203 班航班一条条画出来。写下「香港」，从香港飞出去的航线全亮；再写「东京」，只剩那一条；选了 2019 年 12 月 4 日，那天的太阳和云铺开" /></picture></a></p>

写两座城市，或者一个航班号，再选飞的那天：地球飞到那里，也回到那一天。可以一班一班添，也可以把手上的东西一次全丢进去：航旅纵横的截图、行程单、表格，或者从飞常准、Flighty、Flightradar24 导出的记录。[不注册也能开始](https://flyprint.org/import?hl=zh-Hans&ref=gh-readme-zh)。

<p align="center"><a href="https://flyprint.org/flights/DEMO-265?hl=zh-Hans&amp;fly=1&amp;ref=gh-readme-zh"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/refly-still-zh.webp" /><img src="docs/assets/refly-zh.webp" width="72%" alt="再飞一遍：2025 年 12 月 4 日，阿姆斯特丹到开普敦，穿过日内瓦上空的云，下午越过撒哈拉，日落在右侧窗外" /></picture></a>&nbsp;<a href="https://flyprint.org/flights/DEMO-265?hl=zh-Hans&amp;ref=gh-readme-zh"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/card-flight-zh.webp" /><img src="docs/assets/film-zh.webp" width="25.3%" alt="同一班存成的竖版视频：从阿姆斯特丹起飞，越过撒哈拉，18:23 日落，夜里到开普敦，最后收在一张写着航线和时刻的卡片上" /></picture></a></p>
<p align="center"><sub>再飞一遍：沿着真正飞过的路，地面、云和太阳都是那一天的。右边是同一班存成的视频，22 秒，在手机上就能做。<a href="https://flyprint.org/flights/DEMO-265?hl=zh-Hans&amp;fly=1&amp;ref=gh-readme-zh">飞一次这一班</a>。</sub></p>

<p align="center"><img src="docs/assets/places.webp" width="960" alt="足迹页：夜里的地球上，这位旅客去过的国家和省份亮成白天；旁边是去过的 24 个国家和地区，每一个都从卫星影像上剪下来，写着哪一年第一次到" /></p>
<p align="center"><sub>去过的地方是白天，没去过的还在夜里。</sub></p>

<p align="center"><img src="docs/assets/year-film-zh.webp" width="188" alt="一年的航班一条接一条划过夜里的地球，数字跟着往上走" />&nbsp;&nbsp;<img src="docs/assets/card-places-zh.webp" width="188" alt="足迹的图：24 个国家和地区，上面是把它们点亮的地球" />&nbsp;&nbsp;<img src="docs/assets/card-flight-zh.webp" width="188" alt="一班航班的图：阿姆斯特丹到开普敦，飞过白天的非洲" />&nbsp;&nbsp;<img src="docs/assets/card-two-zh.webp" width="188" alt="两位旅客的图：一起飞了 56 次" /></p>
<p align="center"><sub>可以发给别人的：十四秒放完一年，去过的所有地方，某一班，或者两个人一起飞过的全部。都在你自己的浏览器里生成。</sub></p>

## 自己查任何一班飞机

那天到底几点起飞，是哪架飞机，走的哪条路？[`sky/`](sky/README.zh-CN.md) 能回答 2023 年 2 月 17 日以来、世界各地被听到的航班。不要 key，不用注册，也不用装东西。

```console
$ python3 sky/find.py LH454 2026-12-24 --path lh454.geojson

DLH454 FRA-SFO   D-AIXE   A359
  left   2026-12-24 10:30  Frankfurt
  landed 2026-12-24 12:53  San Francisco
  way    1,726 points in lh454.geojson
```

![黑底上一天里全世界的航班，细线在北美和欧洲最密，夜里飞的是蓝色，极夜边缘是金色](docs/assets/sky-day.webp)

<sub>2026 年 12 月 23 日两端都听到的 55,158 班，颜色是飞行途中的天色。数据来自 [adsb.lol](https://adsb.lol) 和它的志愿者，ODbL 许可。中国内地的接收机很少，图上几乎是空的。</sub>

## 怎么做的

[HOW.zh-CN.md](HOW.zh-CN.md) 从高处讲整套设计：怎么不花钱在全世界的航班里找出一班，怎么让两颗卫星拍的地面像同一张照片，怎么只凭航班算出一个人的家在哪里。

## 哪些是开放的

- **航班目录**和生成、查询它的工具，就在这里，每天早上更新。
- **航迹 1.5.1**，最后一个开源的版本：[源码](https://github.com/billpwchan/flyprint/tree/v1.5.1)是 MIT 许可，也有 Docker 镜像可以[自己部署](https://github.com/billpwchan/flyprint/blob/v1.5.1/README.zh-CN.md)。

之后的版本在 [flyprint.org](https://flyprint.org/?hl=zh-Hans&ref=gh-readme-zh) 上用。iPhone App 在做。

## 告诉我

哪里不对，缺了什么，哪一班显示得奇怪：[开一个 issue](https://github.com/billpwchan/flyprint/issues/new/choose)，或者写信到 [hello@flyprint.org](mailto:hello@flyprint.org)。公开的 issue 里请不要放自己的订单和行程。

<sub>[Bill Chan](https://billpwchan.art/?ref=gh-flyprint) 用 Claude Code 做的。图里的旅客是虚构的。来源和许可见 [NOTICE](NOTICE)。</sub>
