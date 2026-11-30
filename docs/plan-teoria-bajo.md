# Plan: teoría del bajo conectada con cada canción

Idea: usar el orden de *Teoría del Bajo Simplificada* (Melvin Tellier) como **ruta de aprendizaje**, pero contada con nuestras propias palabras y ejemplos sacados de la canción que estás aprendiendo. Cada concepto se desbloquea, se practica tocando (con la detección de notas que ya tiene la app) y da puntos, como en Rocksmith.

> **Derechos de autor:** el repositorio es público. La app **no copia** texto, gráficos ni ejercicios del libro: los conceptos de teoría (escalas, intervalos, acordes…) son libres, pero las explicaciones las escribimos nosotros. Del libro solo se usa el **orden** de los temas y, como mucho, una referencia tipo «Para profundizar: capítulo 3 del libro».

## Lo que ya existe y se aprovecha

| Ya está | Dónde | Sirve para |
|---|---|---|
| Ruta «Estudiar tema» con 8 misiones, XP, niveles, insignias y repaso espaciado | `study.js` | El sistema de premios y desbloqueos |
| Tonalidad estimada (Krumhansl) y función de cada nota (raíz, 3ª, 5ª…) | `study-tools.js` | Detectar escala, tonalidad y arpegios de la canción |
| Cada nota se marca acertada o fallada mientras tocas (`gem.state`) | `learn.js` | Encontrar los compases donde fallas |
| Detección de lo que tocas por el micrófono o la interfaz | `pitch.js`, `learn.js` | Ejercicios donde tocas una escala o un intervalo y la app comprueba |
| Historial de intentos y récords por instrumento | `learn.js` | Medir el progreso |
| Compases, cuerda y traste de cada nota | tablatura | Ubicar los conceptos en el diapasón |

## La ruta de teoría (8 niveles, en el orden del libro)

| Nivel | Tema | Qué detecta la app en tu canción | Ejercicio que se juega |
|---|---|---|---|
| 1 | Notas y semitonos/tonos | Qué notas usa la canción y en qué trastes | Nombra la nota del traste que se ilumina; toca un tono arriba / un semitono abajo |
| 2 | El diapasón del bajo | Rango de trastes, cuerdas al aire, posición más usada | Encuentra la misma nota en otra cuerda; octavas |
| 3 | Tonalidades y escalas | Tonalidad y escala que mejor encaja (mayor, menor, pentatónicas, blues) y qué notas se salen | Toca la escala de la canción subiendo y bajando; la app marca cada nota |
| 4 | Intervalos y acordes | Saltos frecuentes (octava, quinta, cromatismos) y arpegios raíz-3ª-5ª | Toca el intervalo que se pide; identifica mayor/menor de oído |
| 5 | Progresiones | Raíz de cada compás → grados (I, IV, V, vi) y progresiones conocidas (I-V-vi-IV…) | Toca solo las raíces sobre la canción; adivina el siguiente grado |
| 6 | Lectura y técnicas | Lectura de la tablatura de la canción; técnicas cuando vengan en el arreglo (slides, ligados, bends) | Lee 2 compases sin la autopista y tócalos |
| 7 | Ritmo y compás | Métrica, figuras más usadas (corcheas, semicorcheas, puntillos), síncopas | Toca solo el ritmo en una nota (cuerda al aire) con el metrónomo |
| 8 | Círculo de quintas | Tonalidad en el círculo, relativa mayor/menor | Transporta un riff a la tonalidad vecina (usa el cambio de tono que ya existe) |

Los niveles se abren **en orden**, como pide el libro (no saltarse capítulos). Un nivel se gana con una lección corta (1–2 pantallas) + su ejercicio aprobado. Cada canción vuelve a mostrar los niveles ya ganados **con sus propios ejemplos**, así que repasas sin que se repita igual.

## Tareas

### Fase 1 — «Teoría en esta canción» (base, sin premios todavía)
- [ ] **T1. Analizador de la canción** (`theory.js`, nuevo): a partir de las notas del arreglo calcula tonalidad, escala que encaja y notas fuera de ella, rango de trastes y posición, intervalos más frecuentes, raíz por compás → grados y progresión, figuras rítmicas y compás. Con pruebas usando canciones de ejemplo.
- [ ] **T2. Tarjeta «Lo que usa esta canción»** en Aprende la canción: 3 a 5 conceptos detectados, cada uno con una frase propia y el compás donde aparece (botón «Escuchar ese compás»).
- [ ] **T3. Tips durante la práctica**: al pausar o al terminar un intento, un consejo ligado a lo que falló (ej.: «En el compás 12 la línea baja por la escala menor: piensa en la posición del traste 5»).

### Fase 2 — Ruta de niveles con premios
- [ ] **T4. Lecciones cortas** escritas por nosotros para los 8 niveles (en `wwwroot/lessons/`, en español, con diagramas del diapasón dibujados por la app).
- [ ] **T5. Ejercicios jugables** con la detección de notas: tocar escala, intervalo, raíces, ritmo. Aprobado con un % de precisión.
- [ ] **T6. Desbloqueo y XP**: integrar los niveles con el XP, niveles e insignias de `study.js` (ej. insignias «Diapasón claro», «Oído de escala», «Raíces firmes»). Guardar el progreso de teoría por persona, no por canción.

### Fase 3 — Como Rocksmith: repetir lo que falló
- [ ] **T7. Puntos débiles**: después de cada intento, juntar los compases con más notas falladas y ofrecer «Repasar 3 partes difíciles» (bucle + velocidad bajada que sube sola al acertar).
- [ ] **T8. Lecciones por técnica**: si el arreglo trae slap, ligados, slides o bends (canciones importadas de .psarc o marcadas a mano), mostrar «Lección de slap» antes de esa parte, con un ejercicio aislado. Los videos van como **búsqueda en YouTube** (enlace, sin descargar ni alojar nada). *El libro no trae slap: esa lección la escribimos aparte.*
- [ ] **T9. Bonificaciones**: puntos extra por pasar limpio una parte que antes fallabas, por racha de días y por terminar una lección ligada a la canción.

### Antes de empezar, a revisar
- Las canciones hechas desde MIDI casi nunca traen técnicas (slap, ligados): la T8 sirve sobre todo para canciones importadas de .psarc. Se puede agregar marcarlas a mano en un compás.
- La detección de tonalidad ya existe; hay que comprobar qué tan bien acierta con varias canciones antes de construir encima (T1).
