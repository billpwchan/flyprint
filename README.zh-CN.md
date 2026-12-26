<div align="center">
  <h1>航迹</h1>
  <p><strong>飞过，就有航迹。</strong><br />飞过的每一班，替你留着。下一班，替你盯着。</p>
  <p><a href="https://flyprint.org/?hl=zh-Hans&amp;ref=gh-readme-zh"><strong>打开 flyprint.org</strong></a> · <a href="#自己查任何一班飞机">公开的航班数据</a> · <a href="HOW.zh-CN.md">怎么做的</a> · <a href="README.md">English</a></p>
</div>

<p align="center"><a href="https://flyprint.org/?hl=zh-Hans&amp;ref=gh-readme-zh"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/overview.webp" /><img src="docs/assets/hero-zh.webp" width="960" alt="flyprint.org 的首页：一班从阿姆斯特丹飞过白天的非洲到开普敦，一架正在夜里飞越乌拉尔山去上海的飞机，然后是画在同一个地球上的九年航班" /></picture></a></p>

写一个航班号和飞的那天，或者写两座城市，地球就转到那一天。可以一班一班添，也可以把手上的东西一次全丢进去：航旅纵横的截图、行程单、表格，或者从飞常准、Flighty、Flightradar24 导出的记录。[不注册也能开始](https://flyprint.org/import?hl=zh-Hans&ref=gh-readme-zh)。

<p align="center"><img src="docs/assets/places.webp" width="960" alt="足迹页：夜里的地球旁边写着 203 班、417,521 公里，每条航线下面的地面被照亮一道，左边列着每座城市和住过的夜晚" /></p>
<p align="center"><sub>九年放在一起看：去过哪些城市，各住了几晚，机翼下经过了哪些地面。</sub></p>

<p align="center"><img src="docs/assets/two.webp" width="960" alt="两位旅客在同一个地球上：一起飞了 56 次，在那之前还同一天到过北京机场、同时在巴厘岛" /></p>
<p align="center"><sub>两个人，一个地球：第一次一起飞之前在哪里擦肩而过，后来又一起飞过哪些。</sub></p>

<p align="center"><img src="docs/assets/year-film-zh.webp" width="360" alt="一年的航班一条接一条划过夜里的地球，数字跟着往上走" /></p>
<p align="center"><sub>一年飞过的，十四秒放完。在你自己的浏览器里生成，可以发给别人。</sub></p>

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
