/**
 * Calculadora Samsung (Forzaje Temporal) - PWA
 * Clon Pixel-Perfect One UI Dark Mode (AMOLED) para Samsung Galaxy S23 Ultra
 * Lógica de Mentalismo / Forzaje Matemático basada en Sensores de Orientación
 */

(function () {
  'use strict';

  // =========================================================================
  // Estados del Efecto de Magia
  // =========================================================================
  const STATE = {
    NORMAL: 1,       // Calculadora real funcionando 100%
    FACE_DOWN: 2,    // Móvil boca abajo: pantalla bloqueada con respuesta háptica
    FORCED_READY: 3  // Móvil boca arriba: número forzado calculado y mostrado
  };

  let currentState = STATE.NORMAL;
  let currentSubtotal = 0;
  let targetNumber = 0;
  let forcedNumber = 0;
  let targetDateInfo = null;
  let blindTapCount = 0;
  let isAddPendingInState3 = false;

  // Timers y Flags
  let faceDownTimer = null;
  let longPressCTimer = null;
  let isLongPressCActive = false;
  let wakeLock = null;
  let lastTopTapTime = 0;

  // Estado interno de la calculadora
  let currentRawInput = '0';     // Expresión matemática interna sin formato de puntos
  let currentExpression = '';   // Línea superior de expresión previa
  let isResultDisplayed = false;

  // Elementos del DOM
  const mainDisplay = document.getElementById('mainDisplay');
  const expressionDisplay = document.getElementById('expressionDisplay');
  const previewDisplay = document.getElementById('previewDisplay');
  const faceDownOverlay = document.getElementById('faceDownOverlay');
  const topResetZone = document.getElementById('topResetZone');
  const keyClear = document.getElementById('keyClear');
  const btnBackspace = document.getElementById('btnBackspace');
  const btnHistory = document.getElementById('btnHistory');
  const keypad = document.getElementById('keypad');

  // Elementos del HUD de Depuración
  const testHud = document.getElementById('testHud');
  const hudState = document.getElementById('hudState');
  const hudSubtotal = document.getElementById('hudSubtotal');
  const hudTargetTime = document.getElementById('hudTargetTime');
  const hudTargetNum = document.getElementById('hudTargetNum');
  const hudForcedNum = document.getElementById('hudForcedNum');
  const hudSensorBeta = document.getElementById('hudSensorBeta');
  const hudBlindTaps = document.getElementById('hudBlindTaps');
  const hudCloseBtn = document.getElementById('hudCloseBtn');

  // Botones de Simulación HUD
  const btnSimFaceDown = document.getElementById('btnSimFaceDown');
  const btnSimBlindTap = document.getElementById('btnSimBlindTap');
  const btnSimFaceUp = document.getElementById('btnSimFaceUp');
  const btnSimLongPressC = document.getElementById('btnSimLongPressC');
  const btnSimReset = document.getElementById('btnSimReset');

  // =========================================================================
  // 1. Formateador Numérico Español (es-ES)
  // Separador de miles: punto (.) y decimal: coma (,)
  // =========================================================================

  /**
   * Formatea un número puro según el estándar de España.
   * Ejemplos: 28111125 -> "28.111.125", -1234.5 -> "-1.234,5"
   */
  function formatSpanishNumber(val) {
    if (val === null || val === undefined || val === '') return '0';
    if (val === 'Error') return 'Error';

    const str = String(val);
    const isNegative = str.startsWith('-') || str.startsWith('−');
    const cleanStr = isNegative ? str.slice(1) : str;

    let parts = cleanStr.split(/[,.]/);
    let intPart = parts[0] || '0';
    let decPart = parts.length > 1 ? parts[1] : null;

    // Puntos de miles
    intPart = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

    let formatted = isNegative ? `-${intPart}` : intPart;
    if (decPart !== null) {
      formatted += `,${decPart}`;
    } else if (str.endsWith(',') || str.endsWith('.')) {
      formatted += ',';
    }

    return formatted;
  }

  /**
   * Formatea dinámicamente cualquier expresión en pantalla mientras se teclea,
   * aplicando puntos de miles a cada grupo numérico sin romper decimales ni operadores.
   * Ejemplo: "8900 × 13000" -> "8.900 × 13.000"
   */
  function formatDisplayExpression(expr) {
    if (!expr) return '0';
    if (expr === 'Error') return 'Error';

    return expr.replace(/(\d+)([,.]?)(\d*)/g, (match, intPart, sep, decPart) => {
      const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
      if (sep === ',' || sep === '.') {
        return formattedInt + ',' + decPart;
      }
      return formattedInt;
    });
  }

  /**
   * Autoescalado dinámico de la fuente según la cantidad de caracteres
   */
  function updateDisplayFontSize(text) {
    const str = String(text);
    const len = str.length;
    mainDisplay.className = 'main-number-line';

    // Expresión larga con operadores: tamaño fijo y salto de línea entre
    // operandos (como One UI), sin partir nunca un número por la mitad.
    if (/\s/.test(str) && len > 12) {
      mainDisplay.classList.add('font-scale-small', 'is-expression');
      return;
    }

    if (len <= 7) {
      mainDisplay.classList.add('font-scale-large');
    } else if (len <= 9) {
      mainDisplay.classList.add('font-scale-medium');
    } else if (len <= 12) {
      mainDisplay.classList.add('font-scale-small');
    } else if (len <= 15) {
      mainDisplay.classList.add('font-scale-xsmall');
    } else {
      mainDisplay.classList.add('font-scale-tiny');
    }
  }

  /**
   * Actualiza el render visual de las tres líneas de la pantalla
   */
  function renderScreen(rawInput, expressionText, previewText) {
    if (rawInput !== undefined) {
      currentRawInput = String(rawInput);
      const formattedMain = formatDisplayExpression(currentRawInput);
      mainDisplay.textContent = formattedMain;
      updateDisplayFontSize(formattedMain);
    }
    if (expressionText !== undefined) {
      currentExpression = String(expressionText);
      expressionDisplay.textContent = currentExpression;
    }
    if (previewText !== undefined) {
      previewDisplay.textContent = previewText ? `= ${previewText}` : '';
    }
    updateHudInfo();
  }

  // =========================================================================
  // 2. Motor Matemático y Evaluación
  // =========================================================================

  /**
   * Evaluador aritmético recursivo puro (sin eval ni Function)
   */
  function evaluateArithmetic(src) {
    let pos = 0;
    const peek = () => src[pos];
    const consume = () => src[pos++];

    function parseExpr() {
      let left = parseTerm();
      while (peek() === '+' || peek() === '-') {
        const op = consume();
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }

    function parseTerm() {
      let left = parseFactor();
      while (peek() === '*' || peek() === '/') {
        const op = consume();
        const right = parseFactor();
        left = op === '*' ? left * right : left / right;
      }
      return left;
    }

    function parseFactor() {
      if (peek() === '+') { consume(); return parseFactor(); }
      if (peek() === '-') { consume(); return -parseFactor(); }
      if (peek() === '(') {
        consume();
        const val = parseExpr();
        if (peek() === ')') consume();
        return val;
      }
      const start = pos;
      while (pos < src.length && /[0-9.]/.test(src[pos])) pos++;
      if (pos === start) throw new Error('Unexpected token');
      const num = Number(src.slice(start, pos));
      if (Number.isNaN(num)) throw new Error('Invalid number');
      return num;
    }

    const val = parseExpr();
    if (pos !== src.length) throw new Error('Trailing tokens');
    return val;
  }

  /**
   * Limpia y normaliza una expresión matemática para evaluación segura
   */
  function parseAndEvaluate(expr) {
    if (!expr) return 0;
    try {
      let sanitized = expr
        .replace(/×/g, '*')
        .replace(/÷/g, '/')
        .replace(/−/g, '-')
        .replace(/\./g, '')       // Quitar puntos de miles
        .replace(/,/g, '.')       // Cambiar coma decimal a punto
        .replace(/%/g, '*0.01');  // Porcentaje

      // Limpieza de caracteres no válidos
      sanitized = sanitized.replace(/[^0-9+\-*/().]/g, '');
      if (!sanitized) return 0;

      // Si termina en operador suelto, recortarlo para evaluar
      sanitized = sanitized.replace(/[+\-*/.]+$/, '');
      if (!sanitized) return 0;

      // Evaluación segura sin eval/Function
      const result = evaluateArithmetic(sanitized);
      if (!isFinite(result) || isNaN(result)) return 'Error';

      // Redondeo de precisión
      return Math.round(result * 100000000) / 100000000;
    } catch (e) {
      return null;
    }
  }

  /**
   * Extrae el valor numérico puro del display actual
   */
  function getCurrentNumericValue() {
    let valStr = currentRawInput
      .replace(/\./g, '')
      .replace(/,/g, '.');

    if (/[×÷−+\-*/]/.test(valStr)) {
      const evaluated = parseAndEvaluate(valStr);
      if (evaluated !== null && evaluated !== 'Error') return evaluated;
    }

    const n = parseFloat(valStr);
    return isNaN(n) ? 0 : n;
  }

  /**
   * Calcula la vista previa en tiempo real estilo Samsung One UI
   */
  function updateLivePreview() {
    if (/[×÷−+\-*/]/.test(currentRawInput)) {
      const prev = parseAndEvaluate(currentRawInput);
      if (prev !== null && prev !== 'Error') {
        previewDisplay.textContent = `= ${formatSpanishNumber(prev)}`;
        return;
      }
    }
    previewDisplay.textContent = '';
  }

  // =========================================================================
  // 3. Lógica del Efecto de Magia (Máquina de Estados)
  // =========================================================================

  /**
   * Lee la fecha y hora exacta del sistema, suma +1 minuto (gestionando automáticamente
   * segundos, minutos 59, 23h, cambio de día o fin de mes) y genera:
   * Formato DDMMHHMM (sin cero a la izquierda en el día si es menor de 10).
   */
  function calculateMagicTarget() {
    const now = new Date();
    // Sumar exactamente +1 minuto
    const targetDate = new Date(now.getTime() + 60 * 1000);

    const day = targetDate.getDate(); // 1 a 31 (SIN cero inicial si < 10)
    const month = String(targetDate.getMonth() + 1).padStart(2, '0'); // 01 a 12
    const hours = String(targetDate.getHours()).padStart(2, '0'); // 00 a 23
    const minutes = String(targetDate.getMinutes()).padStart(2, '0'); // 00 a 59

    const targetStr = `${day}${month}${hours}${minutes}`;
    targetNumber = parseInt(targetStr, 10);

    // Calcular el número forzado
    forcedNumber = targetNumber - currentSubtotal;

    targetDateInfo = {
      targetDate,
      day,
      month,
      hours,
      minutes,
      targetStr,
      targetNumber
    };

    return forcedNumber;
  }

  /**
   * Transición a ESTADO 2: Móvil Boca Abajo
   * Bloqueo táctil con respuesta háptica de 12ms por toque
   */
  function enterStateFaceDown() {
    if (currentState === STATE.FACE_DOWN) return;

    // Guardar el Subtotal actual antes del forzaje
    currentSubtotal = getCurrentNumericValue();
    currentState = STATE.FACE_DOWN;
    blindTapCount = 0;
    isAddPendingInState3 = false;

    // Activar overlay de bloqueo táctil
    faceDownOverlay.classList.remove('hidden');

    // Confirmación háptica sutil de entrada
    triggerHaptic(20);

    console.log(`[Magia] ESTADO 2 ACTIVADO: Subtotal memorizado = ${currentSubtotal}`);
    updateHudInfo();
  }

  /**
   * Transición a ESTADO 3: Móvil Boca Arriba (Cálculo del forzaje)
   */
  function enterStateForcedReady() {
    if (currentState === STATE.FORCED_READY) return;

    // Si NO venimos de boca abajo (Plan B), recalcular el subtotal con lo que hay en pantalla
    if (currentState !== STATE.FACE_DOWN) {
      currentSubtotal = getCurrentNumericValue();
    }

    currentState = STATE.FORCED_READY;
    faceDownOverlay.classList.add('hidden');

    // Calcular número forzado con la hora actual + 1m
    calculateMagicTarget();

    // ¿Rutina del mago? -> "89 × 13 × 42 +" con la suma pendiente al girar
    isAddPendingInState3 = /\+\s*$/.test(currentRawInput);

    if (isAddPendingInState3) {
      // Se añade el número forzado como sumando, como si se hubiera tecleado a ciegas:
      // "89 × 13 × 42 + 28.062.531". La vista previa gris se oculta para no
      // revelar el resultado antes de pulsar "=".
      renderScreen(`${currentRawInput.trimEnd()} ${forcedNumber}`, undefined, '');
      isResultDisplayed = false;
    } else {
      // Flujo alternativo: sin "+" pendiente, se muestra el número forzado solo
      renderScreen(String(forcedNumber), '', '');
      isResultDisplayed = true;
    }

    // Micro-vibración discreta
    triggerHaptic(25);

    console.log(`[Magia] ESTADO 3 ACTIVADO: Objetivo=${targetNumber}, Subtotal=${currentSubtotal}, Forzado=${forcedNumber}`);
    updateHudInfo();
  }

  /**
   * ESTADO 4: Resolución y Limpieza
   * Al pulsar '+' y luego '=', o al pulsar '=' en Estado 3
   */
  function resolveMagicTrick() {
    // La expresión superior muestra la suma completa: Subtotal + Forzado
    const exprText = `${formatSpanishNumber(currentSubtotal)} + ${formatSpanishNumber(forcedNumber)}`;
    const finalResult = String(targetNumber);

    renderScreen(finalResult, exprText, '');

    // Volver inmediatamente a ESTADO 1 (calculadora 100% normal y examinable)
    currentState = STATE.NORMAL;
    currentSubtotal = targetNumber;
    isResultDisplayed = true;
    isAddPendingInState3 = false;

    // Vibración suave de resolución exitosa
    triggerHaptic(30);

    console.log('[Magia] ESTADO 4 COMPLETADO: Calculadora devuelta a Estado 1 (examinable).');
    updateHudInfo();
  }

  /**
   * Reinicio instantáneo del juego a Estado 1 con 0
   */
  function resetMagicTrick() {
    currentState = STATE.NORMAL;
    currentSubtotal = 0;
    targetNumber = 0;
    forcedNumber = 0;
    blindTapCount = 0;
    isAddPendingInState3 = false;
    faceDownOverlay.classList.add('hidden');

    renderScreen('0', '', '');
    isResultDisplayed = false;

    triggerHaptic([15, 30, 15]);
    console.log('[Magia] Reinicio instantáneo a Estado 1.');
    updateHudInfo();
  }

  // =========================================================================
  // 4. API Háptica y Screen Wake Lock
  // =========================================================================

  function triggerHaptic(pattern) {
    if ('vibrate' in navigator) {
      try {
        navigator.vibrate(pattern);
      } catch (e) {
        // Ignorar si el navegador no permite vibración
      }
    }
  }

  async function requestScreenWakeLock() {
    if ('wakeLock' in navigator && !wakeLock) {
      try {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => {
          wakeLock = null;
        });
        console.log('[PWA] Screen Wake Lock activado con éxito.');
      } catch (err) {
        console.log('[PWA] Wake Lock no disponible:', err);
      }
    }
  }

  // Re-solicitar Wake Lock si la pestaña vuelve a estar visible
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      requestScreenWakeLock();
    }
  });

  // =========================================================================
  // 5. Sensores de Orientación (DeviceOrientationEvent)
  // =========================================================================

  function handleOrientation(event) {
    const beta = event.beta;
    if (beta === null || beta === undefined) return;

    if (hudSensorBeta) {
      hudSensorBeta.textContent = `${beta.toFixed(1)}°`;
    }

    // Teléfono boca abajo sobre la mesa: beta cercano a ±180°
    const isUpsideDown = Math.abs(beta) >= 150;

    if (currentState === STATE.NORMAL) {
      if (isUpsideDown) {
        if (!faceDownTimer) {
          // Temporizador de 0.7 segundos para confirmar que se colocó en la mesa
          faceDownTimer = setTimeout(() => {
            enterStateFaceDown();
            faceDownTimer = null;
          }, 700);
        }
      } else {
        if (faceDownTimer) {
          clearTimeout(faceDownTimer);
          faceDownTimer = null;
        }
      }
    } else if (currentState === STATE.FACE_DOWN) {
      // Teléfono devuelto boca arriba (plano o en mano hasta vertical): beta < 95°
      if (Math.abs(beta) < 95) {
        enterStateForcedReady();
      }
    }
  }

  if (window.DeviceOrientationEvent) {
    window.addEventListener('deviceorientation', handleOrientation, true);
  }

  // =========================================================================
  // 6. Manejo de Toques Boca Abajo (Vibración Háptica a Ciegas)
  // =========================================================================

  faceDownOverlay.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();

    if (currentState === STATE.FACE_DOWN) {
      // Micro-vibración realista de 12ms en cada toque a ciegas
      triggerHaptic(12);
      blindTapCount++;
      if (hudBlindTaps) hudBlindTaps.textContent = String(blindTapCount);
    }
  });

  // =========================================================================
  // 7. Plan B Manual (Long-press en 'C' durante 1.5s) y Reinicio Rápido
  // =========================================================================

  // Plan B: Mantener pulsado C durante 1.5s activa directamente Estado 3.
  // La pulsación corta de C se ejecuta al LEVANTAR el dedo, para que el
  // long-press no borre la operación antes de calcular el forzaje.
  keyClear.addEventListener('pointerdown', (e) => {
    isLongPressCActive = false;
    longPressCTimer = setTimeout(() => {
      longPressCTimer = null;
      isLongPressCActive = true;
      triggerHaptic([30, 40, 30]); // Patrón háptico secreto de confirmación
      enterStateForcedReady();
    }, 1500);
  });

  const cancelLongPressC = () => {
    if (longPressCTimer) {
      clearTimeout(longPressCTimer);
      longPressCTimer = null;
    }
  };

  keyClear.addEventListener('pointerup', () => {
    const wasShortPress = longPressCTimer !== null && !isLongPressCActive;
    cancelLongPressC();
    if (wasShortPress) handleKeyPress('clear');
    isLongPressCActive = false;
  });
  keyClear.addEventListener('pointerleave', cancelLongPressC);
  keyClear.addEventListener('pointercancel', cancelLongPressC);

  // Reinicio Rápido: Doble toque en la zona superior dentro de 350ms
  topResetZone.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const now = Date.now();
    if (now - lastTopTapTime < 350) {
      resetMagicTrick();
      lastTopTapTime = 0;
    } else {
      lastTopTapTime = now;
    }
  });

  // =========================================================================
  // 8. Efecto Ripple y Delegación de Eventos del Teclado
  // =========================================================================

  function createRipple(event, button) {
    const circle = document.createElement('span');
    const diameter = Math.max(button.clientWidth, button.clientHeight);
    const radius = diameter / 2;

    const rect = button.getBoundingClientRect();
    circle.style.width = circle.style.height = `${diameter}px`;
    circle.style.left = `${event.clientX - rect.left - radius}px`;
    circle.style.top = `${event.clientY - rect.top - radius}px`;
    circle.classList.add('ripple');

    const existingRipple = button.querySelector('.ripple');
    if (existingRipple) existingRipple.remove();

    button.appendChild(circle);
    setTimeout(() => circle.remove(), 400);
  }

  keypad.addEventListener('pointerdown', (e) => {
    // Activar Wake Lock en el primer toque
    requestScreenWakeLock();

    const button = e.target.closest('.key-btn');
    if (!button) return;

    createRipple(e, button);
    triggerHaptic(8); // Respuesta One UI nativa

    const key = button.getAttribute('data-key');
    if (key === 'clear') return; // C se gestiona en pointerup (ver Plan B)
    if (key === 'backspace') {
      if (currentState === STATE.FORCED_READY && isAddPendingInState3) {
        currentState = STATE.NORMAL; // Corregir a mano el sumando devuelve al modo normal
        isAddPendingInState3 = false;
      }
      handleBackspace();
      return;
    }
    handleKeyPress(key);
  });

  // 3 toques rápidos en el icono de Historial abren el HUD en móvil
  let historyTapCount = 0;
  let historyTapTimer = null;
  btnHistory.addEventListener('click', () => {
    historyTapCount++;
    if (historyTapTimer) clearTimeout(historyTapTimer);
    if (historyTapCount >= 3) {
      testHud.classList.toggle('hidden');
      historyTapCount = 0;
    } else {
      historyTapTimer = setTimeout(() => {
        historyTapCount = 0;
      }, 500);
    }
  });

  // =========================================================================
  // 9. Lógica Central de Teclas de la Calculadora
  // =========================================================================

  function handleKeyPress(key) {
    // Boca abajo: ninguna tecla altera la pantalla (blindaje extra al overlay)
    if (currentState === STATE.FACE_DOWN) return;

    // En ESTADO 3 (Número forzado visible en pantalla):
    if (currentState === STATE.FORCED_READY && isAddPendingInState3) {
      // Rutina "89 × 13 × 42 + [forzado]": la calculadora vuelve a ser 100% real.
      // Al pulsar "=" se evalúa la expresión de verdad y da el Número Objetivo.
      currentState = STATE.NORMAL;
      isAddPendingInState3 = false;
      if (key === 'clear') {
        resetMagicTrick();
        return;
      }
      // El resto de teclas siguen el flujo normal (incluido "=")
    } else if (currentState === STATE.FORCED_READY) {
      if (key === 'add') {
        // Mago pulsa '+': muestra la expresión con el subtotal previo
        isAddPendingInState3 = true;
        const expr = `${formatSpanishNumber(currentSubtotal)} + `;
        renderScreen(String(forcedNumber), expr, '');
        return;
      }
      if (key === 'equals') {
        // Mago pulsa '=': resolución inmediata al Número Objetivo
        resolveMagicTrick();
        return;
      }
      if (key === 'clear') {
        if (!isLongPressCActive) {
          resetMagicTrick();
        }
        return;
      }
    }

    // Tecla CLEAR (C)
    if (key === 'clear') {
      if (isLongPressCActive) return; // Si fue long-press activando el truco, no borrar
      currentRawInput = '0';
      currentExpression = '';
      previewDisplay.textContent = '';
      isResultDisplayed = false;
      renderScreen('0', '', '');
      return;
    }

    // Si había un resultado previo y se escribe un número, iniciar nueva cifra
    if (isResultDisplayed && /[0-9]/.test(key)) {
      currentRawInput = '0';
      isResultDisplayed = false;
    } else if (isResultDisplayed && ['add', 'subtract', 'multiply', 'divide'].includes(key)) {
      isResultDisplayed = false;
    }

    // Números (0-9)
    if (/[0-9]/.test(key)) {
      appendDigit(key);
      return;
    }

    // Coma decimal (,)
    if (key === 'comma') {
      appendComma();
      return;
    }

    // Operadores básicos (+, −, ×, ÷)
    if (['add', 'subtract', 'multiply', 'divide'].includes(key)) {
      appendOperator(key);
      return;
    }

    // Porcentaje (%)
    if (key === 'percent') {
      handlePercent();
      return;
    }

    // Paréntesis ( )
    if (key === 'brackets') {
      handleBrackets();
      return;
    }

    // Alternar signo (+/-)
    if (key === 'sign') {
      handleSignToggle();
      return;
    }

    // Botón Igual (=)
    if (key === 'equals') {
      handleEquals();
      return;
    }
  }

  function appendDigit(digit) {
    if (currentRawInput === '0' || currentRawInput === 'Error') {
      currentRawInput = digit;
    } else {
      currentRawInput += digit;
    }
    renderScreen(currentRawInput);
    updateLivePreview();
  }

  function appendComma() {
    if (/[×÷−+\-*/]\s*$/.test(currentRawInput)) {
      currentRawInput += ' 0,';
    } else {
      const segments = currentRawInput.split(/[×÷−+\-*/]/);
      const lastSegment = segments[segments.length - 1];
      if (!lastSegment.includes(',')) {
        currentRawInput += ',';
      }
    }
    renderScreen(currentRawInput);
  }

  function appendOperator(opKey) {
    const symbolMap = {
      add: '+',
      subtract: '−',
      multiply: '×',
      divide: '÷'
    };
    const symbol = symbolMap[opKey];

    // Reemplazar operador si el usuario presiona dos seguidos
    if (/[×÷−+]\s*$/.test(currentRawInput)) {
      currentRawInput = currentRawInput.replace(/[×÷−+]\s*$/, `${symbol} `);
    } else {
      currentRawInput += ` ${symbol} `;
    }
    renderScreen(currentRawInput);
    updateLivePreview();
  }

  function handleBackspace() {
    if (currentState === STATE.FACE_DOWN) return;
    if (currentRawInput.length <= 1 || currentRawInput === 'Error') {
      currentRawInput = '0';
    } else {
      if (/\s[×÷−+]\s$/.test(currentRawInput)) {
        currentRawInput = currentRawInput.slice(0, -3);
      } else {
        currentRawInput = currentRawInput.slice(0, -1);
      }
    }
    renderScreen(currentRawInput);
    updateLivePreview();
  }

  function handlePercent() {
    const evaluated = parseAndEvaluate(currentRawInput);
    if (evaluated !== null && evaluated !== 'Error') {
      const val = evaluated / 100;
      currentRawInput = String(val).replace('.', ',');
      renderScreen(currentRawInput);
      updateLivePreview();
    }
  }

  function handleBrackets() {
    const openCount = (currentRawInput.match(/\(/g) || []).length;
    const closeCount = (currentRawInput.match(/\)/g) || []).length;

    if (openCount === closeCount || /[×÷−+\-*/(]\s*$/.test(currentRawInput)) {
      if (currentRawInput === '0') currentRawInput = '(';
      else currentRawInput += '(';
    } else if (openCount > closeCount && /[0-9)]$/.test(currentRawInput.trim())) {
      currentRawInput += ')';
    }
    renderScreen(currentRawInput);
    updateLivePreview();
  }

  function handleSignToggle() {
    if (!/[×÷−+/*]/.test(currentRawInput) || currentRawInput.startsWith('−') || currentRawInput.startsWith('-')) {
      if (currentRawInput.startsWith('−') || currentRawInput.startsWith('-')) {
        currentRawInput = currentRawInput.slice(1);
      } else if (currentRawInput !== '0') {
        currentRawInput = '−' + currentRawInput;
      }
      renderScreen(currentRawInput);
      updateLivePreview();
    }
  }

  function handleEquals() {
    const evaluated = parseAndEvaluate(currentRawInput);
    if (evaluated !== null && evaluated !== 'Error') {
      const expr = currentRawInput;
      currentSubtotal = evaluated;
      // Decimal interno siempre con coma: el punto se reserva para miles
      currentRawInput = String(evaluated).replace('.', ',');

      renderScreen(currentRawInput, formatDisplayExpression(expr), '');
      isResultDisplayed = true;
      console.log(`[Calculadora] Resultado: ${evaluated} (Subtotal actualizado)`);
    } else if (evaluated === 'Error') {
      renderScreen('Error', currentRawInput, '');
      isResultDisplayed = true;
    }
  }

  // =========================================================================
  // 10. Panel de Pruebas / Modo Mago (Desktop HUD)
  // Activable con la tecla 'D' o 3 clics en Historial
  // =========================================================================

  function updateHudInfo() {
    if (!hudState) return;

    const stateNames = {
      [STATE.NORMAL]: 'ESTADO 1: Real (Normal)',
      [STATE.FACE_DOWN]: 'ESTADO 2: Boca Abajo (Bloqueado)',
      [STATE.FORCED_READY]: 'ESTADO 3: Forzaje Listo'
    };
    hudState.textContent = stateNames[currentState] || 'Desconocido';
    hudSubtotal.textContent = formatSpanishNumber(currentSubtotal);

    if (targetDateInfo) {
      hudTargetTime.textContent = `${targetDateInfo.hours}:${targetDateInfo.minutes}:00 (+1m)`;
      hudTargetNum.textContent = formatSpanishNumber(targetNumber);
      hudForcedNum.textContent = formatSpanishNumber(forcedNumber);
    } else {
      hudTargetTime.textContent = '--:--:--';
      hudTargetNum.textContent = '--------';
      hudForcedNum.textContent = '--------';
    }
  }

  // Soporte teclado físico de ordenador y tecla 'D' para alternar HUD
  window.addEventListener('keydown', (e) => {
    if (e.key === 'd' || e.key === 'D') {
      testHud.classList.toggle('hidden');
    }
    if (/[0-9]/.test(e.key)) handleKeyPress(e.key);
    if (e.key === '+') handleKeyPress('add');
    if (e.key === '-') handleKeyPress('subtract');
    if (e.key === '*') handleKeyPress('multiply');
    if (e.key === '/') handleKeyPress('divide');
    if (e.key === ',' || e.key === '.') handleKeyPress('comma');
    if (e.key === 'Enter' || e.key === '=') handleKeyPress('equals');
    if (e.key === 'Backspace') handleBackspace();
    if (e.key === 'Escape' || e.key === 'c' || e.key === 'C') handleKeyPress('clear');
  });

  hudCloseBtn.addEventListener('click', () => testHud.classList.add('hidden'));

  // Botones de simulación en el HUD
  btnSimFaceDown.addEventListener('click', () => enterStateFaceDown());
  btnSimBlindTap.addEventListener('click', () => {
    if (currentState === STATE.FACE_DOWN) {
      triggerHaptic(12);
      blindTapCount++;
      if (hudBlindTaps) hudBlindTaps.textContent = String(blindTapCount);
    } else {
      triggerHaptic(12);
    }
  });
  btnSimFaceUp.addEventListener('click', () => enterStateForcedReady());
  btnSimLongPressC.addEventListener('click', () => enterStateForcedReady());
  btnSimReset.addEventListener('click', () => resetMagicTrick());

  // =========================================================================
  // 11. Registro del Service Worker (PWA Offline)
  // =========================================================================

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      let refreshing = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (refreshing) return;
        refreshing = true;
        window.location.reload();
      });

      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          reg.update();
          console.log('[PWA] Service Worker registrado con alcance:', reg.scope);
        })
        .catch((err) => {
          console.log('[PWA] Error al registrar Service Worker:', err);
        });
    });
  }

  // Render inicial en 0
  renderScreen('0', '', '');
  console.log('[Calculadora Samsung One UI] Inicializada correctamente.');
})();
