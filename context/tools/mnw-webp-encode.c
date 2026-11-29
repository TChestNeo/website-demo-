#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <webp/encode.h>

#define MAX_SIDE 2560
#define MAX_OUTPUT (30u * 1024u * 1024u)

static int integer(const char *text, int minimum, int maximum) {
    char *end = NULL;
    long value = strtol(text, &end, 10);
    return end == text || *end || value < minimum || value > maximum ? -1 : (int)value;
}

int main(int argc, char **argv) {
    if (argc == 2 && strcmp(argv[1], "--version") == 0) {
        const int version = WebPGetEncoderVersion();
        printf("%d.%d.%d\n", (version >> 16) & 255, (version >> 8) & 255, version & 255);
        return 0;
    }
    if (argc != 4) return 2;
    const int width = integer(argv[1], 1, MAX_SIDE);
    const int height = integer(argv[2], 1, MAX_SIDE);
    const int quality = integer(argv[3], 0, 100);
    if (width < 0 || height < 0 || quality < 0) return 2;

    const int stride = width * 4;
    const size_t length = (size_t)height * (size_t)stride;
    uint8_t *pixels = malloc(length);
    if (!pixels) return 1;
    if (fread(pixels, 1, length, stdin) != length || getchar() != EOF || ferror(stdin)) {
        free(pixels);
        return 1;
    }
    uint8_t *output = NULL;
    const size_t size = quality == 0
        ? WebPEncodeLosslessRGBA(pixels, width, height, stride, &output)
        : WebPEncodeRGBA(pixels, width, height, stride, (float)quality, &output);
    free(pixels);
    const int written = size && size <= MAX_OUTPUT && fwrite(output, 1, size, stdout) == size && fflush(stdout) == 0;
    WebPFree(output);
    return written ? 0 : 1;
}
