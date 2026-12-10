import { describe, expect, it } from 'vitest';
import { menuGesture } from './playbackActions';

describe('portão da reprodução', () => {
  it("menuGesture('Document...') é null: abre também tocando", () => {
    // No original o item fica habilitado e a janela abre com a reprodução andando.
    expect(menuGesture('Document...')).toBeNull();
    // O portão continua valendo para o resto (Convert to Symbol é um gesto de palco).
    expect(menuGesture('Convert to Symbol...')).toBe('stageCommand');
  });
});

describe('portão da reprodução: Import', () => {
  it('durante a reprodução o Import to Stage é ignorado (como o Paste) e o Import to Library não para (chrome)', () => {
    expect(menuGesture('Import to Stage...')).toBe('stageCommand');
    expect(menuGesture('Import to Library...')).toBe('chrome');
  });
});
