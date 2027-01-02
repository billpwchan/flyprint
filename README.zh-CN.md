<div align="center">
  <img src="docs/assets/mark.svg" width="76" alt="" />
  <h1>航迹</h1>
  <p><strong>把每一次飞行画在地球上</strong><br />沿当天的航路回放飞行，保存为视频，并关注下个航班的登机口和延误。</p>
  <p><a href="https://flyprint.org/?hl=zh-Hans&amp;ref=gh-readme-zh"><strong>打开 flyprint.org</strong></a> · <a href="https://apps.apple.com/app/id6853458448?ct=gh-readme-zh&amp;mt=8"><strong>App Store</strong></a> · <a href="#公开的航班数据">公开的航班数据</a> · <a href="HOW.zh-CN.md">工作原理</a> · <a href="README.md">English</a></p>
</div>

<p align="center"><a href="https://flyprint.org/?hl=zh-Hans&amp;ref=gh-readme-zh"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/overview.webp" /><img src="docs/assets/hero-zh.webp" width="960" alt="flyprint.org 首页：夜间的地球上，城市灯光亮起，十年间的 203 次飞行依次画出。输入“香港”，显示从香港出发的所有航线；再输入“东京”，只保留这一条；选择 2019 年 12 月 4 日后，地球显示当天的日照和云图" /></picture></a></p>

输入航班号，或者出发和到达城市，再选择日期，就可以添加一个航班。过去的航班可以一次导入：航旅纵横的截图、电子行程单、表格，以及从飞常准、Flighty 和 Flightradar24 导出的文件。[无需注册即可开始](https://flyprint.org/import?hl=zh-Hans&ref=gh-readme-zh)。

<p align="center"><a href="https://flyprint.org/flights/DEMO-265?hl=zh-Hans&amp;fly=1&amp;ref=gh-readme-zh"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/refly-still-zh.webp" /><img src="docs/assets/refly-zh.webp" width="72%" alt="回放飞行：2025 年 12 月 4 日，阿姆斯特丹到开普敦，穿过日内瓦上空的云层，下午飞越撒哈拉，日落出现在右侧窗外，夜间降落开普敦" /></picture></a>&nbsp;<a href="https://flyprint.org/flights/DEMO-265?hl=zh-Hans&amp;ref=gh-readme-zh"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/card-flight-zh.webp" /><img src="docs/assets/film-zh.webp" width="25.3%" alt="同一次飞行保存的竖屏视频：从阿姆斯特丹起飞，飞越撒哈拉，18:23 日落，夜间到达开普敦，最后显示航线和起降时间" /></picture></a></p>
<p align="center"><sub>回放飞行：沿实际飞行轨迹，显示当天的云图和日照。右侧是同一次飞行保存的视频，时长 22 秒，可以在手机上生成。<a href="https://flyprint.org/flights/DEMO-265?hl=zh-Hans&amp;fly=1&amp;ref=gh-readme-zh">回放这次飞行</a></sub></p>

<p align="center"><a href="https://flyprint.org/?year=2025&amp;hl=zh-Hans&amp;ref=gh-readme-zh"><img src="docs/assets/trips.webp" width="860" alt="三个手机画面：2025 年的旅程，每一段都配有目的地的照片，有巴塞罗那、开普敦、马拉喀什、哥本哈根、尼斯和伦敦；开普敦旅程的页面，上方是日落时的桌山；这位旅客飞到过的所有城市，排成一面照片墙" /></a></p>
<p align="center"><sub>航班自动归成一段段旅程，配上当地的照片，再去一次就换一张。照片来自 Wikimedia Commons，<a href="https://flyprint.org/sources/photographs?hl=zh-Hans">作者和许可在这里</a>。</sub></p>

<p align="center"><img src="docs/assets/places.webp" width="960" alt="足迹页：夜间的地球上，这位旅客去过的国家和省份显示为白天；旁边列出去过的 24 个国家和地区，每个都配有卫星影像和首次到访的年份" /></p>
<p align="center"><sub>去过的国家和地区显示为白天，其他地方保持夜景。</sub></p>

<p align="center"><img src="docs/assets/year-film-zh.webp" width="188" alt="一年的飞行依次划过夜间的地球，次数随之增加" />&nbsp;&nbsp;<img src="docs/assets/card-places-zh.webp" width="188" alt="足迹分享图：24 个国家和地区，上方是点亮这些地方的地球" />&nbsp;&nbsp;<img src="docs/assets/card-flight-zh.webp" width="188" alt="单次飞行分享图：阿姆斯特丹到开普敦，从白天飞进黑夜" />&nbsp;&nbsp;<img src="docs/assets/card-two-zh.webp" width="188" alt="两位旅客的分享图：一起飞行 56 次" /></p>
<p align="center"><sub>可以分享 14 秒的年度回顾、足迹、任意一次飞行，以及两个人一起飞过的航班。图片和视频都在你的浏览器中生成。</sub></p>

## 公开的航班数据

[`sky/`](sky/README.zh-CN.md) 收录 2023 年 2 月 17 日以来全球接收站记录到的航班，可以查询一个航班的实际起降时间、执飞飞机和飞行轨迹。无需 API key，无需注册或安装。

```console
$ python3 sky/find.py LH454 2026-12-24 --path lh454.geojson

DLH454 FRA-SFO   D-AIXE   A359
  left   2026-12-24 10:30  Frankfurt
  landed 2026-12-24 12:53  San Francisco
  way    1,726 points in lh454.geojson
```

![一天内的全球航班，以细线画在黑色背景上：北美和欧洲最密集，夜间飞行为蓝色，极夜边缘为金色](docs/assets/sky-day.webp)

<sub>2026 年 12 月 23 日起飞和降落均有记录的 55,158 个航班，颜色表示飞行途中的天色。数据来自 [adsb.lol](https://adsb.lol) 及其志愿者，采用 ODbL 许可。中国内地的接收站很少，因此图中几乎没有航线。</sub>

## 工作原理

[HOW.zh-CN.md](HOW.zh-CN.md) 介绍整体设计：怎样在全球航班中免费查到一个航班，怎样把两颗卫星的影像调成统一的地面，以及怎样仅凭航班推算居住地。

## 开放内容

- **航班数据**，以及生成和查询数据的工具：在本仓库中，每天早上更新。
- **航迹 1.5.1**，最后一个开源版本：[源码](https://github.com/billpwchan/flyprint/tree/v1.5.1)采用 MIT 许可，并提供 Docker 镜像，可以[自行部署](https://github.com/billpwchan/flyprint/blob/v1.5.1/README.zh-CN.md)。

更新的版本请访问 [flyprint.org](https://flyprint.org/?hl=zh-Hans&ref=gh-readme-zh)。iPhone、iPad 和 Apple Watch 版已在 [App Store](https://apps.apple.com/app/id6853458448?ct=gh-readme-zh&mt=8) 上架（暂不含中国大陆）。

## 反馈

如果发现错误、缺少的功能或显示异常的航班，请[提交 issue](https://github.com/billpwchan/flyprint/issues/new/choose)，或发送邮件至 [hello@flyprint.org](mailto:hello@flyprint.org)。issue 是公开的，请不要附上自己的订单或行程。

<sub>[Bill Chan](https://billpwchan.art/?ref=gh-flyprint) 使用 Claude Code 开发。图中的旅客均为虚构。来源和许可见 [NOTICE](NOTICE)。</sub>
