# Melloku 0.2.0 (предварительный релиз)

Melloku — небольшой типизированный язык с проверяемыми целыми, явными лимитами и несколькими способами исполнения. Это первый открытый предварительный релиз на GitHub, не стабильный релиз и не универсальная песочница. [Скачать](https://github.com/cthegost/melloku/releases/tag/v0.2.0). Основной [README](README.md) написан на английском, подробная [спецификация](SPEC.md) — на русском.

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

Сравнения скорости и сырые данные — [benchmarks/matched](benchmarks/matched/README.md). Показана конкретная проверяемая арифметика, не универсальный выигрыш над Rust. Активный deadline/polling выделен отдельно. Лицензия [MIT](LICENSE), copyright (c) 2026 cthegost. Исходники и релиз открыты на GitHub, package private=true; публикации в npm нет.
