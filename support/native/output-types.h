#ifndef MELLOKU_OUTPUT_TYPES_H
#define MELLOKU_OUTPUT_TYPES_H
#include <sys/types.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>

#define V6_OUTPUT_BUFFER (32u*1024u)
#define V6_OUTPUT_PATH_LIMIT 4096u

typedef struct V6Output {
    bool active, committed, made_dir, known_dir, made_file, known_file;
    int parent_fd, dir_fd, file_fd;
    struct stat parent_stat, dir_stat, file_stat;
    char parent[V6_OUTPUT_PATH_LIMIT+1u], target[V6_OUTPUT_PATH_LIMIT+1u], stage[96];
    char buffer[V6_OUTPUT_BUFFER];
    size_t used;
} V6Output;

typedef struct V6Context {
    V5Context base;
    V6Output out;
    bool success; /* setjmp-external completion state */
} V6Context;
#endif
