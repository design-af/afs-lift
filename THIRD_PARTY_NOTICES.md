# Third-party notices

## react-native-body-highlighter

The body outline and muscle shapes in `src/data/body.json` come from
[react-native-body-highlighter](https://github.com/HichamELBSI/react-native-body-highlighter) 3.2.0.

MIT License

Copyright (c) 2022 ELABBASSI Hicham

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## free-exercise-db

Exercise library data in `src/data/fedb.json` comes from
[free-exercise-db](https://github.com/yuhonas/free-exercise-db), released into the public domain (Unlicense).

## exercises-dataset (exercise animations)

The exercise names and file paths in `src/data/gv.json` come from
[hasaneyldrm/exercises-dataset](https://github.com/hasaneyldrm/exercises-dataset), MIT License,
Copyright (c) 2026 Hasan Emir Yıldırım.

The animation GIFs themselves are **© Gym visual — https://gymvisual.com/**. They are not included in this
repository or the app: the app loads the 180×180 versions from that dataset's public CDN copy when online,
and shows the "© Gym visual" credit wherever one appears. Their use is governed by Gym visual's terms:
https://gymvisual.com/content/3-terms-and-conditions-of-use

```
MIT License

Copyright (c) 2026 Hasan Emir Yıldırım

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation and data files (the "Software"),
to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

------------------------------------------------------------------------------
MEDIA EXCEPTION
------------------------------------------------------------------------------

The MIT license above covers ONLY the code, tooling, dataset structure, and
instruction text/translations in this repository.

It DOES NOT cover the exercise media in the `images/` and `videos/`
directories. That media is © Gym visual (https://gymvisual.com/) and is
included here with the rights holder's written permission, at 180×180
resolution, and must retain the attribution "© Gym visual —
https://gymvisual.com/". Its use and reuse are governed by Gym visual's Terms
& Conditions (https://gymvisual.com/content/3-terms-and-conditions-of-use) and
by `NOTICE.md` in this repository — NOT by the MIT license above. Cloning this
repository does not grant you any license to the media; obtain your own from
Gym visual.
```

## Food data

- `src/data/foods.json` is built from the USDA National Nutrient Database for Standard Reference, Release 28
  (U.S. Department of Agriculture, Agricultural Research Service). Public domain.
- Brand searches use USDA FoodData Central (https://fdc.nal.usda.gov), CC0 1.0.
- Barcode lookups use Open Food Facts (https://world.openfoodfacts.org). The database is available under the
  Open Database License (https://opendatacommons.org/licenses/odbl/1-0/), its contents under the Database
  Contents License.
- Supplement searches use the NIH Dietary Supplement Label Database (https://dsld.od.nih.gov), public domain.
- Nutrition labels are read on the phone by Google's ML Kit text recognition, under the ML Kit terms
  (https://developers.google.com/ml-kit/terms).
