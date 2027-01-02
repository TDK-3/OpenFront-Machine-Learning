// SPDX-License-Identifier: AGPL-3.0-only
// Native port of PlayerExecution.floodComponent (OpenFront v0.38.2 engine).
//
// Bit-exact with the TypeScript original: the same visited stamps, the same
// component size, and the same fallout flag. The only difference is where the
// scratch stack lives (a C++ vector instead of the shared JS array); the
// stack is empty on return in both versions, so nothing observable changes.
//
// JS signature (see native/README.md):
//   floodComponent(state: Uint16Array, visited: Uint32Array, w, h, start,
//                  tGen, areaGen, mySmallID, ownerMask, falloutMask) -> number
// Returns size * 2 + (metFallout ? 1 : 0). Size is far below 2^52, so the
// double is exact.
#define NAPI_VERSION 8
#include <node_api.h>

#include <cstdint>
#include <vector>

namespace {

struct Flood {
  const uint16_t* state;
  uint32_t* visited;
  int64_t w;
  int64_t h;
  uint32_t me;
  uint32_t ownerMask;
  uint32_t falloutMask;
  uint32_t areaGen;
  uint32_t tGen;
  std::vector<int64_t> stack;

  inline uint32_t owner(int64_t t) const { return state[t] & ownerMask; }
  inline bool fallout(int64_t t) const { return (state[t] & falloutMask) != 0; }

  // Mirrors PlayerExecution.seedSpan: pushes the first tile of each unstamped
  // run of ours in [from, to]; returns whether any other tile has fallout.
  bool seedSpan(int64_t from, int64_t to) {
    bool inRun = false;
    bool met = false;
    for (int64_t t = from; t <= to; t++) {
      if (visited[t] < areaGen && owner(t) == me) {
        if (!inRun) {
          stack.push_back(t);
          inRun = true;
        }
      } else {
        inRun = false;
        if (!met) met = fallout(t);
      }
    }
    return met;
  }

  // Mirrors PlayerExecution.floodComponent (scanline fill of the 4-way
  // component of `start` among our tiles not yet stamped in this pass).
  bool run(int64_t start, uint64_t& size) {
    stack.clear();
    stack.push_back(start);
    bool met = false;
    size = 0;
    const int64_t lastRow = (h - 1) * w;
    while (!stack.empty()) {
      const int64_t seed = stack.back();
      stack.pop_back();
      if (visited[seed] >= areaGen) continue;
      const int64_t rowStart = seed - (seed % w);
      const int64_t rowEnd = rowStart + w - 1;
      int64_t l = seed;
      while (l > rowStart && visited[l - 1] < areaGen && owner(l - 1) == me) l--;
      int64_t r = seed;
      while (r < rowEnd && visited[r + 1] < areaGen && owner(r + 1) == me) r++;
      for (int64_t t = l; t <= r; t++) visited[t] = tGen;
      size += static_cast<uint64_t>(r - l + 1);
      met = met || (l > rowStart && fallout(l - 1)) || (r < rowEnd && fallout(r + 1));
      if (rowStart > 0) met = seedSpan(l - w, r - w) || met;
      if (rowStart < lastRow) met = seedSpan(l + w, r + w) || met;
    }
    return met;
  }
};

napi_value Throw(napi_env env, const char* msg) {
  napi_throw_error(env, nullptr, msg);
  return nullptr;
}

bool GetInt64(napi_env env, napi_value v, int64_t& out) {
  return napi_get_value_int64(env, v, &out) == napi_ok;
}

napi_value FloodComponent(napi_env env, napi_callback_info info) {
  size_t argc = 10;
  napi_value argv[10];
  if (napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc < 10) {
    return Throw(env, "floodComponent: expected 10 arguments");
  }

  napi_typedarray_type stateType, visitedType;
  size_t stateLen = 0, visitedLen = 0;
  void* stateData = nullptr;
  void* visitedData = nullptr;
  napi_value stateAb, visitedAb;
  size_t stateOff = 0, visitedOff = 0;
  if (napi_get_typedarray_info(env, argv[0], &stateType, &stateLen, &stateData, &stateAb, &stateOff) != napi_ok ||
      stateType != napi_uint16_array) {
    return Throw(env, "floodComponent: state must be a Uint16Array");
  }
  if (napi_get_typedarray_info(env, argv[1], &visitedType, &visitedLen, &visitedData, &visitedAb, &visitedOff) != napi_ok ||
      visitedType != napi_uint32_array) {
    return Throw(env, "floodComponent: visited must be a Uint32Array");
  }

  int64_t w, h, start, mySmallID, ownerMask, falloutMask;
  int64_t tGen, areaGen;
  if (!GetInt64(env, argv[2], w) || !GetInt64(env, argv[3], h) || !GetInt64(env, argv[4], start) ||
      !GetInt64(env, argv[5], tGen) || !GetInt64(env, argv[6], areaGen) || !GetInt64(env, argv[7], mySmallID) ||
      !GetInt64(env, argv[8], ownerMask) || !GetInt64(env, argv[9], falloutMask)) {
    return Throw(env, "floodComponent: numeric arguments must be integers");
  }
  if (w <= 0 || h <= 0 || start < 0 || start >= w * h || static_cast<size_t>(w * h) > stateLen ||
      static_cast<size_t>(w * h) > visitedLen) {
    return Throw(env, "floodComponent: bad grid or start");
  }

  Flood f{};
  f.state = static_cast<const uint16_t*>(stateData);
  f.visited = static_cast<uint32_t*>(visitedData);
  f.w = w;
  f.h = h;
  f.me = static_cast<uint32_t>(mySmallID);
  f.ownerMask = static_cast<uint32_t>(ownerMask);
  f.falloutMask = static_cast<uint32_t>(falloutMask);
  f.areaGen = static_cast<uint32_t>(areaGen);
  f.tGen = static_cast<uint32_t>(tGen);

  uint64_t size = 0;
  const bool met = f.run(start, size);
  double result = static_cast<double>(size) * 2.0 + (met ? 1.0 : 0.0);
  napi_value out;
  if (napi_create_double(env, result, &out) != napi_ok) return Throw(env, "floodComponent: create failed");
  return out;
}

napi_value Init(napi_env env, napi_value exports) {
  napi_value fn;
  if (napi_create_function(env, "floodComponent", NAPI_AUTO_LENGTH, FloodComponent, nullptr, &fn) != napi_ok) {
    return nullptr;
  }
  if (napi_set_named_property(env, exports, "floodComponent", fn) != napi_ok) return nullptr;
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
