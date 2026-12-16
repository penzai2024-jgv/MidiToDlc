# MidiToDlc — MIDI + audio → canción para Rocksmith 2014

Convierte un MIDI y el audio de la canción en un `.psarc` listo para la carpeta `dlc` de Rocksmith 2014 Remastered (PC).

## Uso rápido
1. Doble clic en **`Abrir MidiToDlc.bat`**. Se abre `http://localhost:5178` en el navegador.
2. Sube el **MIDI** (uno con todas las pistas, o varios: por ejemplo uno de guitarra y otro de bajo) y el **audio** (mp3, wav, ogg o flac).
3. En **Pistas para Rocksmith** marca Guitarra Lead, Guitarra Rhythm y/o Bajo, y elige para cada una la pista del MIDI y la afinación. Todas van en el mismo `.psarc`, como arreglos de la misma canción.
4. Escribe el título y el artista.
5. Pulsa **Crear canción**. El `.psarc` queda en `Documentos\Rocksmith CDLC`, con el nombre `Artista - Canción - Versión_p.psarc`, y, si marcas la casilla, se copia solo a `Rocksmith2014\dlc`.

## Revisar antes de exportar
Al cargar el MIDI aparece **Vista previa**:
- **Pistas del MIDI**: las notas de cada pista y canal. Con **S** suena solo esa pista y con **M** se silencia.
- **Instrumentos reales**: las notas suenan con grabaciones de cada instrumento, según lo que indique el MIDI. Si lo desmarcas, o si no se pueden cargar, suena un sintetizador sencillo. Se oye como un instrumento real, no como la grabación original, y los bends y slides no están en el MIDI.
- **Tablatura**: la cuerda y el traste de cada nota, calculados igual que al exportar. Dice también cuántas notas del MIDI no entraron.
- **Partitura**: las notas de un arreglo o de cualquier pista del MIDI, con compases, armadura y figuras. Es de lectura y va en un solo pentagrama: si dos notas se solapan, la primera se corta donde empieza la otra. Haz clic en una nota para saltar a ella.
- **Piano**: las notas caen sobre un teclado, cada instrumento en su color, y la tecla se ilumina cuando la nota llega. Puedes ver todas las pistas o solo una.
- **Probar el desfase**: reproduce el audio junto con las notas, activa **Clic en cada nota** y ajústalo con los botones −50 a +50 mientras suena. El valor es el mismo que se exporta.

La **barra de abajo** siempre está a la vista mientras revisas:
- **Pistas** (T): la lista de instrumentos con S y M. Tocar un nombre lo vuelve la pista actual.
- **Velocidad** (S): de 25 % a 150 %, sin cambiar el tono del audio.
- **Bucle** (L): repite el compás que suena, o de un inicio a un fin que marques (se ajustan al pulso más cercano).
- **Orig. / Ambos / Sínt.** (V): oír el audio original, los dos, o solo las notas.
- **Solo** (Alt+M) y **Silenciar** (M): sobre la pista actual.
- **Entrada** (C): un compás de clics antes de empezar. **Metrónomo** (N): clic en cada pulso.
- **Acordes** (A): nombre estimado del acorde que suena, según las pistas que no estén silenciadas. Es una ayuda: con varias melodías a la vez puede no encontrarlo o equivocarse.
- **Imprimir** (P): solo la partitura, desde la pestaña Partitura.
- Más atajos: Espacio para reproducir o pausar, Retroceso para volver al inicio, flechas para moverse 5 segundos.

Todo esto se guarda con la canción, y nada de esto cambia lo que se exporta.

Las notas se ven con sus dos nombres: el americano y debajo el latino (`G4` y `Sol`). En la tablatura, el mástil y el teclado también.

## Grabar un video
La barra y la onda de **Grabar** muestran lo que entra, como al probar un micrófono. **Ocultar ▾** recoge el panel sin detener la grabación, y la pestaña sobre la cámara oculta su vista previa. En **Encima del video** puedes poner el juego, la tablatura o ambos sobre la cámara; **Opacidad** decide cuánto se ven. La tablatura del video es la que corre abajo con **Tablatura abajo**, que también puedes activar solo para leerla mientras tocas.

En **Aprende la canción**, abre **Grabar**, elige cámara, audio y formato, y pulsa **Encender cámara**. Cuando la barra se mueva con el sonido, pulsa **Grabar** y luego **Detener y guardar**: el MP4 queda en tu carpeta de descargas. Si cierras la pantalla grabando, el video también se guarda.

En **Audio** elige la entrada de tu instrumento. Lo que suena en la página (canción, sintetizador o metrónomo, según **Sonido**) se agrega solo, retrasado lo que tarda en llegar a tus audífonos para que quede a tiempo con lo que tocaste. Si la canción trae letra y la tienes activada, **Letra en el video** la pone arriba del video, igual que en pantalla. Equilibra ambos con **Tu instrumento** y **Canción**. La **Mezcla final** baja todo antes de grabar (−6 dB de fábrica) para dejar margen: una canción comercial ya llega cerca de 0 dB y sumarle el instrumento la pasaría. No se comprime nada; si algo aún se pasa, un seguro redondea solo esos picos sin pasar de −0,5 dB. Cada canal tiene su medidor en dB, y el de la **Mezcla final** marca lo que queda en el video: la marca blanca es el pico de los últimos segundos y la luz **CLIP** se queda prendida si ese canal saturó, hasta que le des clic. Si la barra se pone roja, baja la perilla de ganancia de la interfaz o el volumen de tu instrumento, según diga el aviso. Si prefieres grabar todo lo que suena en Windows, elige **Lo que suena en el PC**, comparte **Toda la pantalla** y activa el audio del sistema. Si suena la canción original, el dueño de la música puede reclamar el video y quedarse con los anuncios. Con el formato vertical, deja visible la ventana del navegador mientras grabas: si la minimizas, la imagen se detiene. **Sincronía cámara** retrasa el audio lo que tarda la cámara en entregar la imagen (100 ms de fábrica, se guarda por cámara): si en el video el sonido llega antes que el golpe, súbelo.

**Con el celular como cámara** (mejor calidad): en **Cámara** elige *Celular*, pulsa **Preparar** y conecta la salida de tu interfaz al micrófono del celular (con un cable o adaptador TRRS). Pon el celular a grabar con su app de cámara, pulsa **Grabar** aquí y toca; al terminar detén los dos. Aquí se graba solo el juego, la tablatura o la letra, sin fondo. Pasa el video del celular al PC y pulsa **Importar video del celular**: el programa busca dónde va la canción en su sonido, así que no hace falta arrancar los dos al mismo tiempo, pone el juego encima y guarda el MP4 en Descargas. El sonido es el del celular, con tu instrumento y la canción juntos. Si grabas el celular en vertical, elige **Formato › Vertical** para que el juego llene la pantalla; si no, va en una franja abajo. Pasa el video original (por cable o Drive): WhatsApp lo baja a 480p. Si el aviso dice que el sonido llegó saturado, baja la salida que va al celular o usa un cable atenuador: el micrófono del celular espera un nivel mucho más bajo que el de la interfaz. Necesita ffmpeg (`winget install Gyan.FFmpeg`).

**Manejar el celular desde el PC** (Android por cable USB): conecta el celular con la depuración USB activa, la misma que usa scrcpy (adb viene con scrcpy: `winget install Genymobile.scrcpy`). En modo celular pulsa **Conectar celular por USB**: el programa abre la cámara del celular y la pone en Video. **Ver el celular en el PC (scrcpy)** abre su pantalla para encuadrarte; con el celular acostado, deja **Girar la vista** en 90° (es lo mismo que `scrcpy --orientation=90`). **Grabar** toca el botón de grabar del celular y empieza la capa del juego; con **Cuenta de 2 s y arrancar la canción** (activa de fábrica, sirve también con la cámara del PC) aparece 2, 1 en grande con un clic y la canción arranca sola desde donde está, para que alcances a tomar el instrumento: durante la cuenta no se califica nada; **Detener** para los dos. En cuanto el celular guarda su video, el programa lo trae por el cable (unos 30 MB/s) y lo mezcla. El video es el original de la cámara, sin pasar por la red. Al elegir el celular como cámara y pulsar **Preparar** se conecta solo si está con el cable; antes de tocar grabar, el programa cierra el aviso «Utilizar USB para…» o la galería si quedaron encima de la cámara. Los videos se buscan en todas las carpetas de DCIM (aunque `Camera` se haya renombrado). **Importar video del celular** trae por el cable el último video si lo grabaste a mano.

**Usar un video ya grabado del celular**: si la sesión se cerró o se dañó, eliges una toma de la lista (o un archivo del PC), la canción suena desde el inicio grabando solo la tab y, al terminar o al pulsar **Detener**, se alinea por el sonido y se mezcla. Deja la velocidad en 100 % y la tablatura o el juego a la vista.

**Ajustes de la vista**: **Tamaño notas** (en la barra de abajo) agranda las notas y sus números en la pista y en la tablatura, para verlas de lejos al grabarte; **Ajustes → Inclinación de la pista** cambia la perspectiva, y con la tablatura abajo la pista se inclina un poco más sola para que las notas de adelante no tapen las de atrás.

**Canciones de Rocksmith (.psarc)**: al abrirlas se guardan la cuerda y el traste originales de cada nota, así la práctica muestra las mismas posiciones que el juego (vuelve a abrir desde «Buscar en mis canciones de Rocksmith» las que abriste antes). La biblioteca muestra el álbum y el año para distinguir versiones.

## Guitarra acústica (para empezar)

El botón **🎸 Guitarra acústica**, junto a **Aprende la canción** (y en la hoja de cada canción en el celular), abre la letra con los acordes encima, al estilo de las apps para principiantes. La guía una profe que habla, en tres pasos:

1. **Afinar**: cuerda por cuerda, con el micrófono.
2. **Aprender los acordes**: el dibujo con los dedos, cómo se pone cada uno y cómo suena. Con el micrófono cuenta tres rasgueos buenos, y si algo falla dice qué cuerda revisar o con qué acorde lo confundiste.
3. **Tocar la canción**: el acorde que suena va resaltado, con un punto por cada golpe que le queda. La velocidad va del 40 al 125 %. **Esperarme** detiene la canción hasta que suene el acorde y **Decir los acordes** los anuncia antes del cambio. Al terminar dice cuántos salieron, cuál se escapa, en qué cambio llegas tarde y a qué velocidad seguir.

**Simplificado** usa solo acordes mayores y menores, sin los que casi no suenan; **Intermedio** agrega séptimas. Los acordes se calculan con las notas de las pistas: si uno no es, cámbialo en **Aprender los acordes** y cambia en toda la canción. **Usar cejilla** elige el traste en el que quedan más fáciles. La profe no es un chat ni usa internet: sus consejos salen de lo que oye el micrófono. Usa audífonos, para que oiga la guitarra y no la canción.

La voz es la del equipo: en el PC, la de Windows o la del navegador; en la app Android, la del teléfono (hay que volver a armarla con `android\build.ps1`). Sin voz en español, la profe escribe.

## Aprende la canción
Al pulsar **Empezar** con micrófono pasas primero por el afinador del instrumento elegido: toca cada cuerda al aire hasta que quede en verde y luego pulsa **Empezar la canción**. Si no lo necesitas, desmarca **Pasar por el afinador antes de empezar**.

El botón **Aprende la canción**, junto a la vista previa, abre una pantalla al estilo de Rocksmith: las notas vienen hacia el mástil con los colores de cada cuerda y la caja azul marca dónde poner la mano.

1. Elige el instrumento (lead, rhythm, bass u otra pista) y afina como indica la pantalla.
2. Elige la entrada: el micrófono o el cable de tu instrumento. Usa audífonos: si la canción sale por los parlantes, el micrófono también la capta y puede contar notas que no tocaste.
3. Pulsa **Empezar** y toca. Cada nota se valida en altura y en tiempo: Perfecto (hasta 50 ms), Bien (hasta 100 ms), Temprano o Tarde (hasta 150 ms), o falló.

Mientras tocas:
- **Nota bien tocada:** se enciende en amarillo y se desvanece.
- **La misma nota repetida en la misma cuerda:** se ve unida por una banda y su lugar en el mástil queda encendido hasta que la cuerda cambie de traste.
- **Nota que llega:** se ilumina y un marco en el mástil se cierra sobre el lugar donde va a caer.
- **Otra nota:** una flecha indica si subir o bajar y cuántos trastes, suponiendo que sigues en la misma cuerda.
- **Nada a tiempo:** la cuerda que debías tocar parpadea.
- **Fallo:** el mensaje dice si no sonó, si fue otra nota o si llegó a destiempo.
- **Afinación:** un medidor muestra si la nota está alta o baja.

Abajo cambias la velocidad, el sonido (original, sintetizador o ambos) y si suena tu instrumento. También:
- **Vista:** **Juego** es la pantalla normal. **Cámara + juego** pone tu cámara a pantalla completa con solo las notas, las cuerdas y el mástil encima. **Cámara + tablatura** deja la cámara con la tablatura abajo. La primera vez enciende la cámara.
- **Notas en orden:** una lista de todas las notas de la canción como se tocan, con su nombre, cuerda (la 1 es la más aguda) y traste. Las repetidas seguidas se juntan (×3). La que suena se marca, y un clic salta a esa nota.
- **Letra:** si la canción la trae, se ve arriba la línea que se canta, con las sílabas ya cantadas en morado, y la siguiente debajo. Sale del arreglo de voz de los `.psarc` o de los eventos de letra del MIDI (también `.kar`). Las canciones de Rocksmith que ya habías abierto antes la toman al pulsar de nuevo **Abrir** en la búsqueda.

 Espacio pausa, R reinicia, las flechas mueven 5 segundos, Esc sale. Saltar a otro punto reinicia la cuenta desde ahí, y al terminar ves el resultado.

Si tocando a tiempo te marca siempre tarde o temprano, es la demora de tu equipo: el resultado ofrece compensarla, y también puedes ajustar **Latencia** a mano.

Para practicar:
- **Repetir un tramo:** arrastra sobre la barra de arriba, o pulsa **Tramo** (o L) para repetir 4 compases desde donde vas. Un clic en la barra sigue saltando a ese punto.
- **Subir de velocidad:** al repetir un tramo con 90% o más, la velocidad sube 5%, hasta llegar al 100%. Se puede apagar en **Ajustes**.
- **Espérame:** la canción se detiene en cada nota hasta que la toques. Si te trabas, Espacio salta la nota. El porcentaje cuenta las notas acertadas a la primera, no se mide el tiempo y no cuenta para tu récord.
- **Mapa de errores:** la barra de arriba se pinta en verde (90% o más), amarillo (60% o más) o rojo por partes. Al terminar, el resultado ofrece repetir lo más difícil.

Para jugar:
- **Puntos:** cada nota da 100 si es perfecta, 75 si va bien y 50 si llega temprano o tarde, por el multiplicador de tu racha: ×2 a las 10 notas, ×3 a las 25, ×4 a las 50 y ×5 a las 100.
- **Estrellas:** una por tocar, y otra al llegar a 60%, 75%, 90% y 98%. Tocar por debajo del 100% de velocidad o con menos notas limita las estrellas: las 5 son solo con todas las notas al 100%.
- **Récords e historial:** se guardan con la canción, por instrumento, velocidad y dificultad, y se ven al elegir el instrumento. Solo cuentan los intentos de principio a fin, sin saltar y sin Espérame.
- **Dificultad:** los niveles 1 a 4 muestran solo parte de las notas, empezando por las más fuertes de cada compás. **Adaptable** empieza en el nivel 1 y, cada 4 compases, agrega notas si sacas 90% o más, o las quita si bajas de 50%. Los cambios se ven la próxima vez que pases por esa parte. Los niveles los genera la app, así que a veces pueden sonar raros frente a la canción.

En **Ajustes** están la entrada, la **Latencia** y el **Margen** (Estricto 100 ms, Normal 150 ms, Amplio 220 ms), que dice cuánto antes o después todavía cuenta como acierto.

**Con un teclado MIDI** (si no tienes guitarra ni bajo a mano): conéctalo por USB y en **Con qué vas a tocar** elige *Teclado MIDI*. La primera vez el navegador pide permiso. Suena con el instrumento que practicas, o con el que elijas en **Sonido del teclado**, y se abre la vista **Piano**: las notas caen sobre las 25 teclas de tu teclado, con la que toca ahora en amarillo, la correcta en verde y la equivocada en rojo. En **Vista** puedes volver a *Juego*, donde cada ficha dice la nota en vez del traste. La nota vale en cualquier octava, así que alcanza uno de 25 teclas; en los acordes basta con tres de cada cuatro notas distintas. La primera vez pide tocar la tecla de más a la izquierda, para que las teclas de la pantalla sean las tuyas (**Ajustar mi teclado** lo repite, y también corrige un teclado con *Transpose*: si una tecla blanca enciende una negra, úsalo). Con **Octava − / +** eliges qué parte de la canción queda en tus teclas, y se recuerda por canción e instrumento. El sonido se elige por canción: bajo eléctrico, con púa, slap, o de sintetizador digital (años 80) y analógico. En los de bajo suena una nota a la vez, y cada uno trae su respuesta a la fuerza. El volumen está en la barra de abajo (**Teclado**), y también lo mueve una perilla del teclado que mande el control 7. En **Ajustes** también se ve el **Retraso del sonido**: casi todo lo pone la salida de audio, así que si se nota, baja el búfer de la interfaz o prueba otra salida. Funciona en Chrome y Edge del PC. Si no responde, cierra los otros programas que usen el teclado: en Windows suele poder usarlo solo uno a la vez.

Límites: el micrófono oye la nota pero no la cuerda, así que tocarla en otra cuerda también cuenta como acierto. La misma nota en otra octava también cuenta, y en un power chord tocar solo la nota grave puede pasar por el acorde. Los acordes exigen al menos tres cuartas partes de sus notas distintas.

## Mis canciones
Cada MIDI que cargas queda guardado solo, con su audio y su portada. Arriba de la página, en **Mis canciones**, pulsa **Abrir** para volver a una canción tal como quedó: título, desfase, arreglos, afinaciones, pistas silenciadas, volúmenes, pestaña y el punto donde ibas. Los cambios se guardan solos, y si vuelves a subir el mismo MIDI se recupera lo guardado.
- Se guarda en `Documentos\Rocksmith CDLC\Biblioteca`: una base de datos SQLite (`biblioteca.db`) y una carpeta con una copia de los archivos de cada canción. Ocupa lo mismo que esos archivos.
- Cada canción muestra su portada, los instrumentos que tiene, si trae letra, su dificultad (de ● a ●●●●●, por los golpes por segundo del arreglo más rápido) y tu última partida, aunque haya sido con Espérame o por partes. En verde las que ya sacaste con 90% o más.
- **Buscar** filtra por título o artista. **Ordenar por** Recientes, Título, Artista, Dificultad o Rendimiento (tu mejor porcentaje).
- **Eliminar** borra la canción y esas copias. No toca tus archivos originales ni los `.psarc`.

## Buscar carátula y datos
Escribe título y artista, y pulsa **Buscar carátula y datos**. Busca en iTunes, sin cuenta ni clave, y envía solo ese texto. Al pulsar **Usar** se llenan título, artista, álbum y año, y se pone la carátula. Revisa el año, porque a veces es el de una reedición.

## Subir a CustomsForge
Al crear una canción también se guarda `Artista - Canción - Versión.rs2dlc` junto al `.psarc`. Es el proyecto para abrir en DLC Builder, y usa los archivos de la carpeta `_archivos`: no la borres ni la muevas. CustomsForge pide importarlo a los creadores nuevos.

Al crear una canción, o con **Datos CF** en **Mis canciones**, se crea `Artista - Canción - Versión.txt` en `Documentos\Rocksmith CDLC`, con artista, título, álbum, año, versión, duración y afinaciones. Si falta el álbum, el año o la portada, los busca en iTunes, y saca de MusicBrainz los estilos y el país del artista para proponer subgéneros y la etiqueta `Non-English`. A ambos solo les envía el artista y la canción. Ábrelo y completa lo vacío: enlaces, descarga y, en `Instruments:`, requisitos como `Whammy Bar; Capo on Lead` separados por `;`.

**Subir a Drive**, en **Mis canciones**, sube el `.psarc` a la carpeta `MidiToDlc` de tu Google Drive, lo deja abierto a cualquiera que tenga el enlace y pone ese enlace en `Windows download:` del archivo de datos. Necesita [rclone](https://rclone.org), que se instala con `winget install Rclone.Rclone`. La primera vez se abre el navegador para iniciar sesión. Si vuelves a crear el paquete, pulsa de nuevo el botón: el archivo se reemplaza y el enlace sigue igual.

1. Con Tampermonkey en Chrome, abre el enlace **instala el script de Tampermonkey** de **Mis canciones**, con la app abierta.
2. En `https://ignition4.customsforge.com/cdlc/create` aparece un panel abajo a la derecha. Elige el archivo o pega su texto, y pulsa **Rellenar formulario**.
3. El panel trae enlaces para buscar el video en YouTube y la canción en Spotify: pégalos en el formulario.
4. Revisa los datos, acepta las normas y publica. El script nunca acepta las normas ni publica.

## Abrir canciones de Rocksmith (.psarc)
En **Mis canciones**, despliega **Buscar en mis canciones de Rocksmith (.psarc)**. Lee la carpeta `C:\Rocksmith 2014 Edition - Remastered` (puedes escribir otra) y busca por artista, canción, álbum o nombre de archivo. Cada resultado muestra la portada, sus arreglos y si trae letra. Pulsa **Abrir** y la canción pasa a tu biblioteca con sus notas, su audio en ogg, su portada, su letra, su afinación y sus arreglos marcados, sin desfase.
- El paquete original no se modifica. Cada canción abierta ocupa en la biblioteca lo que su audio (unos 4 a 8 MB).
- Se toman las notas del nivel más difícil de cada frase. Bends, slides y demás técnicas no pasan al MIDI.
- La tablatura se recalcula con la digitación automática: las notas son las del paquete, pero la cuerda y el traste pueden ser distintos.
- La misma canción para PC y Mac, o repetida en dos carpetas, se ve una sola vez. Los archivos que no son canciones (`audio.psarc`, `guitars.psarc`…) y los ejercicios de `etudes.psarc` no aparecen.
- Las canciones de `rs1compatibilitydlc` salen como **sin audio**, porque ese paquete solo trae las notas: se oyen con el sintetizador.
- **Detectar desfase** puede dar un valor falso en estas canciones, si el ritmo se repite mucho: confunde un pulso con otro. Ya vienen sincronizadas, así que déjalo en 0.

## ¿No tienes el MIDI? Generarlo desde el audio
1. Una sola vez: doble clic en **`Instalar audio a MIDI.bat`**. Necesita Python 3.12 y descarga cerca de 1 GB (PyTorch para CPU, Demucs y Basic Pitch) en `audio2midi\.venv`.
2. En la página, elige el audio y pulsa **"Generarlo desde el audio (guitarra y bajo)"**. Tarda unos minutos por canción.
3. El MIDI queda cargado solo, con dos pistas (Guitarra y Bajo), y se guarda junto con las pistas separadas en `Documentos\Rocksmith CDLC\<canción>_auto`.

Por línea de comandos: `app\MidiToDlc.exe desde-audio cancion.mp3`, o `crear` sin `--midi` (genera el MIDI y crea guitarra Lead y bajo de una vez).

Cómo funciona: **Demucs** (`htdemucs_6s`, Meta) separa la guitarra y el bajo; **Basic Pitch** (Spotify) pasa cada pista a notas; **librosa** detecta el pulso de la canción y lo escribe como tempo del MIDI, para que los compases de Rocksmith caigan sobre la música.

Si sabes el tempo de la canción, escríbelo en **"BPM aprox."** (o `--bpm 150`): sin esa pista el detector a veces lee el tempo a la mitad, al doble o en 2/3 del real, y entonces las líneas de compás de Rocksmith no coinciden con la música (las notas sí quedan en su sitio).

Qué esperar: es un **borrador**. Comparado con una transcripción hecha a mano de *Quieren dinero*, el bajo acertó en el 68 % de lo que detectó y encontró un poco más de la mitad de las notas; la guitarra encontró el 95 % de los ataques, pero con aproximadamente el doble de notas de las que hay. El bajo suele salir bien. La guitarra, sobre todo con distorsión o con varias guitarras a la vez, trae notas de más y de menos, y conviene revisarla (por ejemplo en EOF o en un editor MIDI) antes de crear el paquete. El compás se asume en 4/4.

## Requisitos (una sola vez)
- **Wwise** de Audiokinetic, versión 2019, 2021, 2022 o 2023. Es gratis: se instala desde el *Audiokinetic Launcher* con una cuenta de Audiokinetic.
  Es la única forma de convertir el audio al formato `.wem` que usa Rocksmith. Sin Wwise la herramienta solo genera el XML y el WAV, que puedes abrir en DLC Builder.
- **RSMods** (o el CDLC Enabler) instalado en Rocksmith para que el juego cargue canciones personalizadas.

## Qué hace por dentro
1. **Lee el MIDI** (DryWetMidi) y lo separa por pista y canal. La batería solo se usa en la vista previa.
2. **Elige cuerda y traste** para cada nota con programación dinámica: busca la digitación que menos mueve la mano por el mástil. Las notas que suenan a la vez se convierten en acordes.
3. **Arma el XML de Rocksmith**: pulsos y compases tomados del tempo del MIDI, notas, acordes, anchors y handshapes.
4. **Prepara el audio**: lo pasa a WAV y le añade 10 s de silencio al inicio y 2 s al final, como pide CustomsForge. Si dos compases vacíos no caben en esos 10 s, el silencio inicial es mayor. También crea la vista previa de 28 s y calcula el volumen de ambos.
5. **Empaqueta con Rocksmith2014.NET** (el motor de DLC Builder): genera frases, secciones y niveles de dificultad (DD), y luego el SNG, el manifiesto, la portada DDS, el audio con Wwise y el `.psarc`.

## Consejos
- Si el MIDI del bajo está escrito una octava arriba (pasa mucho con exportaciones de Guitar Pro), la herramienta lo baja una octava sola.
- Las pistas de batería se ven y se oyen en la vista previa, pero no se pueden elegir como arreglo, aunque no estén en el canal 10.
- En **Tablatura** se ven los arreglos y, en "Otras pistas", los demás instrumentos del MIDI (menos la batería), digitados en bajo si son graves y en guitarra si no. Esas otras pistas son solo para revisar: no se exportan. La nota que suena se ve más grande, en el color de su cuerda y con un brillo amarillo.
- En Tablatura y Partitura se ve también la **posición** de lo que suena, en un mástil o un teclado. Al hacer clic en una nota de la partitura, la canción salta a esa nota y el mástil o el teclado muestran dónde se toca. Los botones S y M de cada instrumento funcionan en todas las pestañas.
- Encima de las pestañas de la vista previa se ven las notas de cada instrumento en el momento actual, según la posición y el desfase. En la batería se ve la pieza que suena (bombo, caja, charles…).
- Lo más importante es que **el MIDI esté sincronizado con el audio**. Si usas la grabación original y no el audio que salió de ese MIDI, pulsa **Detectar desfase** (o usa `crear --offset auto`, o `MidiToDlc.exe desfase cancion.mid cancion.mp3`). Si las notas llegan antes que la música, el valor es positivo; si llegan tarde, negativo. Necesita lo que instala `Instalar audio a MIDI.bat`.
- La detección da un solo valor. Sirve cuando la grabación va a tempo fijo, como la del MIDI; si la banda acelera o frena, avisa de que algunas partes pueden quedar corridas. Si el principio del audio no coincide con el del MIDI (otra canción, otra versión o una intro que el MIDI no tiene), no aplica el valor y te avisa.
- Si el MIDI viene de un transcriptor (Klangio, Songsterr, etc.) que trabajó sobre esa misma grabación, normalmente ya está sincronizado.
- La digitación es automática. Para técnicas (bends, slides, palm mute) abre el XML en EOF o DLC Builder y retócalo.

## Línea de comandos
```
app\MidiToDlc.exe pistas cancion.mid
app\MidiToDlc.exe crear --midi cancion.mid --audio cancion.mp3 --titulo "Mi canción" --artista "Banda" --lead auto --bajo auto --copiar
```
`--lead`, `--rhythm` y `--bajo` aceptan `auto` o el id de la pista que muestra `pistas`. Con `--midi-bajo bajo.mid` (o `--midi-lead`, `--midi-rhythm`) esa pista sale de otro MIDI, y con `--afinacion-bajo` el bajo usa otra afinación.
Más opciones: `--pista <id> --instrumento lead|rhythm|bass` (una sola pista), `--offset <ms>`, `--portada img.png`, `--salida <carpeta>`, `--wwise <ruta a WwiseConsole.exe>`, `--sin-dd`.

## Compilar desde el código
Necesitas el SDK de .NET 10:
```
dotnet publish src\MidiToDlc -c Release -r win-x64 --self-contained true -o app
```

## Créditos (código abierto)
- [Rocksmith2014.NET](https://github.com/iminashi/Rocksmith2014.NET), MIT, de iminashi: SNG, PSARC, DD, Wwise y manifiestos. Está en `vendor/`, y los tonos por defecto de `Tones/` vienen de ahí.
- [DryWetMidi](https://github.com/melanchall/drywetmidi), MIT: lectura del MIDI.
- NAudio y NLayer: lectura de mp3, wav, ogg y flac.
- [abcjs](https://github.com/paulrosen/abcjs), MIT: dibujo de la partitura. Está en `src/MidiToDlc/wwwroot/vendor`.
- [SpessaSynth](https://github.com/spessasus/spessasynth_lib) 4.3.14, Apache-2.0: reproduce los instrumentos reales. Está en `src/MidiToDlc/wwwroot/vendor`.
- [MuseScore General](https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/) 0.2, MIT: banco de sonidos, basado en Fluid R3. Está en `src/MidiToDlc/wwwroot/vendor/soundfont`.

La lista completa de componentes de terceros y sus licencias está en [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).

## Licencia
MidiToDlc es software libre bajo la [GNU GPL versión 3](LICENSE): puedes usarlo, estudiarlo, modificarlo y redistribuirlo, también con fines comerciales, siempre que las versiones que distribuyas sigan bajo la GPLv3 y con su código fuente disponible.

## Aviso legal
- Rocksmith es una marca registrada de Ubisoft Entertainment. MidiToDlc es un proyecto independiente de la comunidad: **no está afiliado a Ubisoft, ni patrocinado ni aprobado por Ubisoft**. El nombre del juego se usa solo para indicar compatibilidad.
- MidiToDlc no incluye, aloja ni distribuye canciones, audios ni contenido del juego. Cada persona es responsable de los archivos que usa y de tener derecho a usarlos.
- Úsalo solo con fines personales: compartir canciones con audio protegido por derechos de autor puede traer problemas legales.
