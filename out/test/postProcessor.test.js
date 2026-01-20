"use strict";
/**
 * PostProcessor 单元测试
 */
Object.defineProperty(exports, "__esModule", { value: true });
const postProcessor_1 = require("../postProcessor");
describe('PostProcessor', () => {
    let processor;
    beforeEach(() => {
        processor = new postProcessor_1.PostProcessor();
    });
    describe('process', () => {
        it('should remove markdown code blocks', () => {
            const input = '```typescript\nconst x = 1;\n```';
            const result = processor.process(input, '');
            expect(result).toBe('const x = 1;');
        });
        it('should remove explanatory text', () => {
            const input = 'Sure, here is the code:\nconst x = 1;';
            const result = processor.process(input, '');
            expect(result).not.toContain('Sure');
            expect(result).toContain('const x = 1');
        });
        it('should limit lines', () => {
            const input = 'line1\nline2\nline3\nline4\nline5';
            const result = processor.process(input, '', { maxLines: 3 });
            const lines = result.split('\n');
            expect(lines.length).toBeLessThanOrEqual(3);
        });
        it('should fix bracket balance', () => {
            const input = 'function test() {';
            const result = processor.process(input, '', { fixBrackets: true });
            expect(result).toContain('}');
        });
    });
    describe('evaluateQuality', () => {
        it('should give low score for empty text', () => {
            const result = processor.evaluateQuality('', '');
            expect(result.score).toBe(0);
            expect(result.shouldRetry).toBe(true);
        });
        it('should give high score for good code', () => {
            const result = processor.evaluateQuality('const x = 1;', '');
            expect(result.score).toBeGreaterThan(0.5);
        });
        it('should detect explanatory text', () => {
            const result = processor.evaluateQuality('Sure, here is the code', '');
            expect(result.score).toBeLessThan(1.0);
        });
    });
});
//# sourceMappingURL=postProcessor.test.js.map