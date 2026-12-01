import { expect, test } from '@playwright/test';

test('scaled ingredients, favorites, sharing, kitchen progress and language survive navigation', async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'share', {value: undefined, configurable: true}));
  await page.goto('./#recipe/bread');
  await expect(page.getByRole('heading', {level: 1})).toHaveText('Schiacciata al rosmarino');
  const flour = page.locator('label.ingredient-row', {hasText: 'Farina'});
  await expect(flour).toContainText('500 g');
  await page.getByRole('button', {name: 'Aumenta porzioni'}).click({clickCount: 2});
  await expect(flour).toContainText('750 g');
  await flour.getByRole('checkbox').check();
  await page.getByRole('button', {name: 'Salva nei preferiti', exact: true}).click();
  await page.getByRole('button', {name: 'Condividi'}).focus();
  await page.keyboard.press('Enter');
  const share = page.getByRole('dialog');
  await expect(share.getByRole('textbox')).toHaveValue(/750 g Farina/);
  await expect(share.getByRole('textbox')).toHaveValue(/6 porzioni/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', {name: 'Condividi'})).toBeFocused();
  await page.getByRole('link', {name: 'Modalità cucina'}).click();
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
  await page.getByText('Lista ingredienti', {exact: true}).click();
  await expect(page.locator('label.ingredient-row', {hasText: 'Farina'}).getByRole('checkbox')).toBeChecked();
  await page.getByRole('link', {name: 'Passaggio successivo'}).click();
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
  await page.getByRole('button', {name: 'Switch to English'}).click();
  await expect(page.getByRole('heading', {level: 1})).toHaveText('Rosemary focaccia');
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuetext', 'Step 2 / 3');
  await page.getByRole('link', {name: 'Exit kitchen mode'}).click();
  await page.reload();
  await expect(page.getByRole('link', {name: 'Kitchen mode'})).toHaveAttribute('href', '#kitchen/bread/2');
  await expect(page.getByRole('button', {name: 'Saved · Remove from favorites', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('link', {name: 'Kitchen mode'}).click();
  await page.getByRole('link', {name: 'Next step'}).click();
  await page.getByRole('link', {name: 'Finish recipe'}).click();
  await expect(page.getByRole('heading', {name: 'Enjoy your meal!'})).toBeVisible();
  await page.getByRole('link', {name: 'Back to recipe'}).click();
  await expect(page.getByRole('link', {name: 'Kitchen mode'})).toHaveAttribute('href', '#kitchen/bread/1');
});

test('independent timers pause, resume, reset, persist and notify outside the kitchen', async ({page}) => {
  await page.clock.install();
  await page.goto('./#kitchen/bread/1');
  await page.getByRole('button', {name: /Tempo ricetta/}).click();
  await expect(page.getByRole('timer')).toHaveText(/^(120:00|119:5\d)$/);
  await page.getByRole('link', {name: 'Gestisci i timer'}).click();
  const name = page.getByRole('textbox', {name: 'Nome', exact: true});
  await name.fill('Caffè');
  await page.getByRole('spinbutton', {name: 'Minuti'}).fill('0');
  await page.getByRole('spinbutton', {name: 'Secondi'}).fill('18');
  await page.getByRole('button', {name: 'Avvia timer', exact: true}).click();
  const timer = page.getByRole('article', {name: 'Caffè', exact: true});
  await expect(page.getByRole('timer')).toHaveCount(2);
  await page.clock.fastForward(2000);
  await timer.getByRole('button', {name: 'Pausa · Caffè'}).click();
  const paused = await timer.getByRole('timer').textContent();
  await page.clock.fastForward(2000);
  await expect(timer.getByRole('timer')).toHaveText(paused!);
  await timer.getByRole('button', {name: 'Riprendi · Caffè'}).click();
  await timer.getByRole('button', {name: 'Reimposta · Caffè'}).click();
  await expect(timer.getByRole('timer')).toHaveText('00:18');
  await timer.getByRole('button', {name: 'Avvia · Caffè'}).click();
  await page.reload();
  await expect(page.getByRole('timer')).toHaveCount(2);
  await page.goto('./#recipe/pasta');
  await page.clock.fastForward(20000);
  const notice = page.getByRole('complementary', {name: 'Avviso timer'});
  await expect(notice).toContainText('Timer terminato · Caffè');
  await notice.getByRole('link', {name: 'Apri timer'}).click();
  await expect(timer.getByRole('timer')).toHaveText('00:00');
  await timer.getByRole('button', {name: 'Elimina timer · Caffè'}).click();
  await expect(page.getByRole('timer')).toHaveCount(1);
});

test('native sharing uses the selected servings and original quantities can be restored', async ({page}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {value: async (data: ShareData) => {
      document.body.dataset.sharedRecipe = JSON.stringify(data);
    }});
  });
  await page.goto('./#recipe/bread');
  await page.getByRole('button', {name: 'Switch to English'}).click();
  await page.getByRole('button', {name: 'Increase servings'}).click();
  await page.getByRole('button', {name: 'Share', exact: true}).click();
  await expect(page.locator('body')).toHaveAttribute('data-shared-recipe', /625 g Wheat flour/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', {name: 'Restore original servings'}).click();
  await page.reload();
  await expect(page.locator('label.ingredient-row', {hasText: 'Wheat flour'})).toContainText('500 g');
});

test('screen lock reports denial, resumes after suspension, and releases on kitchen exit', async ({page}) => {
  // OS decisions are nondeterministic on CI. Simulate only the browser API, keeping the real UI lifecycle.
  await page.addInitScript(() => {
    let requests = 0;
    Object.defineProperty(navigator, 'wakeLock', {value: {
      async request(type: string) {
        if (type !== 'screen') throw new TypeError('Expected screen');
        if (++requests === 1) throw new DOMException('Denied by device', 'NotAllowedError');
        const sentinel = new class extends EventTarget {
          released = false;
          async release() {
            if (this.released) return;
            this.released = true;
            document.body.dataset.screenHeld = 'false';
            this.dispatchEvent(new Event('release'));
          }
        }();
        document.addEventListener('simulate-device-release', () => void sentinel.release(), {once: true});
        document.body.dataset.screenHeld = 'true';
        return sentinel;
      },
    }});
  });
  await page.goto('./#kitchen/bread/1');
  const control = page.getByRole('button', {name: 'Mantieni lo schermo acceso'});
  await expect(control).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('Blocco automatico attivo. Tocca per riprovare.')).toBeVisible();
  await control.click();
  await expect(control).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => document.dispatchEvent(new Event('simulate-device-release')));
  await expect(control).toHaveAttribute('aria-pressed', 'false');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(control).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('link', {name: 'Passaggio successivo'}).click();
  await expect(control).toHaveAttribute('aria-pressed', 'true');
  await control.click();
  await expect(page.locator('body')).toHaveAttribute('data-screen-held', 'false');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(control).toHaveAttribute('aria-pressed', 'false');
  await control.click();
  await expect(control).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('link', {name: 'Esci dalla cucina'}).click();
  await expect(page.locator('body')).toHaveAttribute('data-screen-held', 'false');
});

test('cooking is available when screen wake lock is unsupported', async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'wakeLock', {value: undefined}));
  await page.goto('./#kitchen/bread/1');
  await page.getByRole('button', {name: 'Switch to English'}).click();
  await expect(page.getByText(/adjust your device’s auto-lock/)).toBeVisible();
  await page.getByRole('link', {name: 'Next step'}).click();
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
});

test('a timer finished in a different tab also notifies the tab showing the recipe', async ({page, context}) => {
  await page.goto('./#timers');
  const recipe = await context.newPage();
  // Delay only this tab's clock. Its notice must arrive via Storage before its own deadline.
  await recipe.addInitScript(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() - 3_600_000;
  });
  await recipe.goto('./#recipe/bread');
  await page.getByRole('textbox', {name: 'Nome', exact: true}).fill('Brodo');
  await page.getByRole('spinbutton', {name: 'Minuti'}).fill('0');
  await page.getByRole('spinbutton', {name: 'Secondi'}).fill('2');
  await page.getByRole('button', {name: 'Avvia timer'}).click();
  await expect(page.getByRole('complementary', {name: 'Avviso timer'})).toContainText('Brodo');
  await expect(recipe.getByRole('complementary', {name: 'Avviso timer'})).toContainText('Brodo');
});
