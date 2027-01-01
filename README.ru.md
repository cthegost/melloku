# Melloku: ветка разработки, без нового релиза

**dev.20: нативная сборка проекта и атомарный output-файл.** Проверенный манифест собирает автономный CLI, тестирует точный результат на AST/WASM/native и сохраняет новый UTF-8 отчёт только после успешного исполнения. [Команды, ограничения и roadmap](docs/native-project-output.md). Старые ABI не меняются.

**dev.19: нативные типизированные коллекции.** Новый `cli-collections-v1` поддерживает vec<Record> и map<Record> с AVL-индексом, стабильным порядком вставки и точными лимитами. [Прикладной отчёт и ограничения](docs/native-cli-collections.md). Старые ABI не меняются.

**dev.18: нативные структуры и перечисления.** Отдельный `cli-data-v1` поддерживает неизменяемые вложенные записи, типизированные enum и исчерпывающий match, включая f64. [Прикладной многомодульный отчёт и ограничения](docs/native-cli-data.md). Старые ABI не меняются.

**dev.17: нативные утилиты с входным файлом.** Отдельный `cli-stream-v1` позволяет читать один явно разрешённый файл, не загружая его целиком, со строгой проверкой Unicode и лимитами. [Пример отчёта, команды и ограничения](docs/native-cli-stream.md). Старые ABI не меняются.

**dev.16: нативные строки для прикладного CLI.** На `cli-text-v2` можно найти разделитель, вырезать поле по Unicode-индексам, склеить строки и напечатать числа/флаги. [Пример разбора журнала и ограничения](docs/native-cli-text-v2.md). Форматы dev.15 и более ранних версий остаются без изменений.

**dev.15: нативные CLI с текстовыми аргументами.** [Аудит кадров](docs/native-cli-text.md) принимает название клипа и длительности, считает медленные кадры и предлагает, где искать проблему. После сборки Node для запуска не нужен. Проверено на Linux x64; записи, склейка строк и чтение файлов остаются на AST/WASM.

**dev.14: проверка, тесты и сборка проекта.** Команда `node dist/src/cli.js project test examples/options-frame-report/melloku.json` проверяет реальный отчёт из двух модулей в интерпретаторе и WASM. Сборка не зависит от пути на компьютере, а в манифесте явно указано, какие исходники разрешено читать. [Команды и ограничения](docs/project-workflow.md).

**dev.13: прикладной CLI.** Явные аргументы после `--` через `io::arg_count` / `io::arg`; `--output FILE` буферизует print и безопасно публикует новый файл только после успешного выполнения, без перезаписи. [Отчёт с параметрами](docs/cli-capabilities.md) работает через исходный CLI и независимый WASM пакет. Никакого произвольного доступа к FS у программы.

**dev.12: типизированный индекс по строковому ключу.** `map<Clip>` сохраняет порядок первого добавления, использует сбалансированное дерево вместо линейного поиска и hash-коллизий. Индекс и стабильные проверяемые слоты работают в AST/IR/переносимом WASM. [Отчёт по клипам](docs/record-maps.md) сверяется со старым векторным отчётом на тех же байтах. Не нативный C17 и не общий generic.

**dev.11: растущие типизированные коллекции.** `vec<Frame>` с неизменяемыми записями, проверяемыми get/set/push/pop/len, начальной ёмкостью по выбору, общим лимитом выделений и отменой. [Отчёт по клипам](docs/record-vectors.md) группирует поток строк по неизвестным заранее именам. AST/IR/переносимый WASM; пока не C17 native и не общий generic.

**dev.10: первая потоковая утилита с прикладными типами.** Вариант результата может содержать запись, `io::has_line()` различает EOF и ошибку чтения, `text::find` ищет по Unicode, а `--input ФАЙЛ` даёт программе один буферизованный вход. Для пробы: `node dist/src/cli.js run examples/frame-report/main.mku --input examples/frame-report/frames.tsv`. Работает в интерпретаторе и переносимом WASM; нативная сборка текстовой утилиты пока не поддержана. [Пример, измерения и что ещё не готово](docs/application-core.md).

Melloku — небольшой типизированный язык с проверяемыми целыми, явными лимитами и несколькими способами исполнения. Это локальный кандидат поверх опубликованной v0.2.0, не стабильный релиз и не универсальная песочница. [Скачать](https://github.com/cthegost/melloku/releases/tag/v0.2.0). Основной [README](README.md) написан на английском, подробная [спецификация](SPEC.md) — на русском.

**dev.9:** реальный C17 native typed bulk ABI, только opt-in MELLOKU_NATIVE_ABI=f64-array-v1 (stock only), ровно f64_array → f64_array, приватные checked копии и bounded binary64 file runner с атомарным новым output. Linux x64 проверен; macOS target path существующий, этот ABI там не проверен; Windows не поддержан. При 4096 ROI native 1.212/0.754 против текущего WASM 2.559/1.570 мс (9/10), две matched full-file серии. Rust median быстрее, direct JS смешан, нет общей победы над языками. [Контракт, запуск и измерения](docs/native-bulk-lab11.md). Старые ABI и default неизменны.

**dev.8:** хост-метод `callF64ArrayResult(name,input):Float64Array` с приватной копией входа и результата и точными лимитами; opt-in `buffer:'linear-wide'`, фиксированные 384 КиБ на WASM-экземпляр. ROI1024 в отдельной quiet серии: 790.72→118.86 мкс p50 (6/7 парных побед); JS copy 64.09, Rust copy 13.36 мкс все ещё быстрее. Active, cold и замена рабочих приложений ради скорости не подтверждены. [Полный контракт и измерения](docs/ROI-BULK.md). По умолчанию ничего не меняется.

**dev.7:** exact inline depth и доказуемая bounded read-only loop специализация, только opt-in. В matched quiet RMS4096 Melloku 7.17 мкс p50, Rust private-copy 5.95 мкс (разные общие execution budgets), не победа над Rust в целом. Две сквозные PCM16 серии: −32.85% и −18.82% quiet p50, 10/14 парных worker wins; шумные p95, активный fallback и cold не рекомендуем как ускорение. [Детальный контракт и сырые данные](docs/WASM-PERFORMANCE.md).

**dev.6:** три экспериментальных WASM opt-in режима (структурные переходы, точный fuel, приватный f64 буфер). По умолчанию ничего не меняется. На RMS4096 отдельные matched серии показали улучшение quiet p50 на 14%, 39% и 54%, но при активных отмене/deadline два последних режима дали регрессии. Cold и универсальная победа над Rust/JS не подтверждены. [Полный контракт и измерения](docs/WASM-PERFORMANCE.md).

Для редактора или агента: `npm run --silent melloku -- check --json examples/hello.mku`. Результат с кодом ошибки, файлом, строкой и колонкой приходит в JSON; программа не запускается. [Контракт формата](docs/CHECK-JSON.md).

## Попробовать без установки зависимостей

Из корня репозитория или распакованного архива (уже есть скомпилированный JS):
~~~sh
npm run melloku -- run examples/hello.mku
# Hello, Melloku!
npm run melloku -- run examples/checked-squares.mku
# 385
npm run melloku -- wasm examples/checked-squares.mku
# 385
~~~

Рекомендуется поддерживаемая Node 24. Старые .vibe, npm run vibe, переменные VIBE_* и бинарный WASM ABI сохранены; для новых файлов .mku, переменные MELLOKU_*. Разные значения старых и новых переменных — ошибка.

Отдельный экспериментальный native AOT:
~~~sh
MELLOKU_NATIVE_OPTIMIZATION=s1 npm run melloku -- build-native examples/checked-squares.mku sum_squares demo-native
./demo-native/program run 10
# RESULT 385
~~~
Обычный native stock, S1 opt-in. Только вычислительное подмножество int/bool/int_array. Проверено macOS arm64, x64 под Rosetta и Linux x64; физический Intel Mac, Windows, IA32 не проверены. Отдельно нужен штатный clang/GCC. AST и WASM работают на подходящем Node runtime, а не на любой платформе автоматически.

### Разработчику
npm ci, npm run build, npm test, npm run smoke. Версии зависимостей фиксированы. Публичный core RC не включает сторонние 3D-модели, полную tower defense игру, desktop apps, историю Git и другие проекты. Два теста моделей честно пропускаются, дополнительные платформенные ограничения в RELEASE_NOTES.md.

Сравнения скорости и сырые данные — [benchmarks/matched](benchmarks/matched/README.md). Показана конкретная проверяемая арифметика, не универсальный выигрыш над Rust. Активный deadline/polling выделен отдельно. Собственный код этой версии и документация: [MIT + No Claude 1.0](LICENSE), copyright (c) 2026 cthegost. Исходники доступны на условиях с ограничением для Anthropic, это не OSI open source. §2 допускает собственное использование выбранных инструментов независимыми разработчиками. Уже выпущенная [v0.2.0 остаётся MIT](https://github.com/cthegost/melloku/blob/v0.2.0/LICENSE). Пакет остаётся private=true; публикации в npm нет.

**dev.1:** дробный тип f64, литералы и явные преобразования, AST/IR/WASM и отдельный `callNumeric`. **dev.2:** нативный C17 поддерживает внутренний f64, внешний entry int и native print(f64) пока не поддерживается (выдаётся диагностика). Пример: `node dist/src/cli.js wasm examples/roi-overlap.mku`.

**dev.3:** номинальный неизменяемый struct с полями int/f64/bool/string, конструктором и field access, AST/IR/WASM. Native record пока выдаёт понятную ошибку, числовой ABI прежний. Пример: `node dist/src/cli.js wasm examples/record-roi.mku`.

**dev.4:** плотный fixed-length f64_array, проверяемые get/set и `callF64Array` для одного вызова над приватной копией Float64Array. В default native int ABI f64_array по-прежнему явно отклоняется; dev.9 предоставляет отдельный opt-in typed bulk ABI. Пример: `node dist/src/cli.js wasm examples/f64-array-rms.mku`.

**dev.5:** tagged enum с unit/primitive-payload вариантами, исчерпывающий match с типизированным binding. Можно честно описать собственные Option/Result, generic-типы пока не готовы. AST/IR/WASM; native enum unsupported. Пример: `node dist/src/cli.js wasm examples/enum-roi.mku`.
