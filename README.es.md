# Bucky Laser

[English](README.md) · [Português](README.pt-BR.md) · **Español**

Una app gratuita de escritorio para dibujar, grabar y cortar con láseres de diodo GRBL. Para Windows, funciona sin internet, en español, inglés y portugués.

![Bucky Laser con un dibujo, capas y el simulador conectado](docs/screenshot.png)

## Qué hace

- Importa SVG, PDF, AI, PNG, JPG y BMP; dibuja formas y textos con las fuentes del ordenador.
- Capas en modo línea, discontinua, relleno e imagen, cada una con su velocidad, potencia y pasadas.
- Fotos con varios tipos de tramado, trazado de imágenes, QR y códigos de barras.
- Nombres y números desde una lista, copias en cuadrícula o círculo, juntar piezas, deformar y combinar formas.
- Editar líneas: mover y curvar tramos, recortar, unir puntas sueltas, redondear o achaflanar esquinas, medir.
- Cajas encastradas, piezas incrustadas, texturas y madera flexible (comprobadas por cálculo, aún sin cortar en madera).
- Compensación del corte, puentes, perforado, asistencia de aire y rotativo.
- Cuadrículas de prueba y biblioteca de materiales.
- Encuadre, origen guardado, simulación del trabajo en el tiempo, con barra para pausar y arrastrar, tiempo estimado, pausar y detener, y continuar cerca de donde se detuvo el trabajo.
- Un simulador para probarlo todo sin láser.

## Seguridad

Un láser de diodo puede dejarte ciego y provocar incendios. Usa gafas adecuadas para la longitud de onda de tu láser, ventila, ten un extintor a mano y **nunca dejes sola la máquina en marcha**. Nunca cortes PVC ni vinilo: sueltan gas tóxico. Mantén la mano cerca del botón de encendido: los programas fallan, y si se suelta el cable USB la app ya no puede apagar el láser.

## Estado del proyecto

Este es un proyecto de hobby, hecho por una persona en su tiempo libre, y todavía es nuevo. Hasta ahora se ha usado en una sola máquina real: un láser de diodo con placa MKS DLC32 (GRBL 1.1h). Otras placas GRBL deberían funcionar, pero no se han probado. En esa máquina, los movimientos por encima de 5700 mm/min y los trabajos en el primer minuto después de conectar fallaron a veces; no se conoce la causa. La app espera 30 segundos después de conectar, y puedes cambiarlo o desactivarlo en **Opciones**.

Empieza con el simulador, después encuadra con el láser apagado y prueba en un retal.

## Cómo compilar

Necesitas [Node.js](https://nodejs.org), [Rust](https://rustup.rs) y los [requisitos de Tauri para Windows](https://v2.tauri.app/start/prerequisites/).

```powershell
cd app
npm install
npm run tauri dev     # abrir
npm run tauri build   # generar el instalador
```

Si el enlazador se queja de rutas largas, ejecuta antes `$env:CARGO_TARGET_DIR = "C:\t\laser-target"`.

Pruebas:

```powershell
cargo test -p laser_core                      # núcleo
cd app; npx playwright install chromium; npx playwright test   # interfaz
```

El código y los comentarios están en portugués.

## Ayuda a traducir

Las traducciones están en `app/src/i18n/en.json` y `es.json`: el texto en portugués a la izquierda, la traducción a la derecha. `npm run idiomas`, dentro de `app/`, muestra lo que falta. Las correcciones de hablantes nativos son muy bienvenidas, sobre todo en los avisos de seguridad.

## Licencia

[GPL-3.0](LICENSE). Puedes usarlo, cambiarlo y compartirlo, incluso comercialmente; si distribuyes una versión modificada, debes compartir su código con la misma licencia. No hay garantía. Las bibliotecas usadas, con sus licencias, están en [`TERCEIROS.txt`](app/src-tauri/licencas/TERCEIROS.txt).
