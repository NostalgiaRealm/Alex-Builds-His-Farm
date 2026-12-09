/* Validate the standalone mono Ubisoft MPEG payloads using vgmstream's frame
 * reader. Send the original sample sequence to stdout as float32 PCM. */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <inttypes.h>
#include <string.h>
#include "coding/libs/ubi_mpeg_helpers.h"
#include "coding/libs/minimp3_vgmstream.h"

int main(int argc, char **argv) {
    if (argc != 2) return 2;
    FILE *f = fopen(argv[1], "rb");
    if (!f || fseek(f, 0, SEEK_END)) return 2;
    long size = ftell(f);
    if (size < 6 || size > 100 * 1024 * 1024 || fseek(f, 0, SEEK_SET)) return 2;
    uint8_t *bytes = calloc((size_t)size + 8, 1);
    if (!bytes || fread(bytes, 1, size, f) != (size_t)size) return 2;
    fclose(f);
    uint32_t expected = (uint32_t)bytes[0] | (uint32_t)bytes[1] << 8 |
        (uint32_t)bytes[2] << 16 | (uint32_t)bytes[3] << 24;
    if (expected < 481 || (bytes[5] & 12) != 12) return 2;
    bitstream_t in;
    bm_setup(&in, bytes + 4, size - 4);
    mp3dec_t decoder = {0};
    mp3dec_init(&decoder);
    uint32_t samples = 0;
    while (samples < expected) {
        uint8_t frame[0x400] = {0};
        bitstream_t out;
        bm_setup(&out, frame, sizeof(frame));
        unsigned pos = bm_pos(&in);
        int nbytes = ubimpeg_transform_frame(&in, &out);
        if (!nbytes || in.error || out.error) {
            fprintf(stderr, "Invalid frame at bit %u (%u samples of %u)\n", pos, samples, expected);
            free(bytes);
            return 1;
        }
        mp3dec_frame_info_t info = {0};
        float pcm[1152 * 2];
        int n = mp3dec_decode_frame_ubimpeg(&decoder, frame, nbytes, &info,
                                            NULL, NULL, 0, NULL, UBIMPEG_SURR_NONE, pcm);
        if (n != 1152 || info.channels != 1) return 2;
        uint32_t start = samples ? 0 : 480;
        uint32_t end = expected - samples < (uint32_t)n ? expected - samples : (uint32_t)n;
        if (fwrite(pcm + start, sizeof(float), end - start, stdout) != end - start) return 2;
        samples += n;
    }
    fprintf(stderr, "Consumed %u bits of %ld bytes; declared %u samples\n", bm_pos(&in), size-4, expected);
    free(bytes);
    return 0;
}
