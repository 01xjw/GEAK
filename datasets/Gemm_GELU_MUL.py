import torch
import torch.nn as nn
import torch.nn.functional as F
import triton
import triton.language as tl


@triton.jit
def gelu_mul_inplace_kernel(
    gate_ptr, up_ptr,
    n_elements,
    BLOCK_SIZE: tl.constexpr,
):
    # GELU(gate) * up fused kernel - writes result to gate (in-place)
    # Uses fast sigmoid approximation: GELU(x) ≈ x * sigmoid(1.702 * x)
    pid = tl.program_id(axis=0)
    block_start = pid * BLOCK_SIZE
    offsets = block_start + tl.arange(0, BLOCK_SIZE)
    mask = offsets < n_elements
    
    # Load gate and up
    gate = tl.load(gate_ptr + offsets, mask=mask).to(tl.float32)
    up = tl.load(up_ptr + offsets, mask=mask).to(tl.float32)
    
    # Fast GELU approximation: x * sigmoid(1.702 * x)
    gelu_gate = gate * tl.sigmoid(1.702 * gate)
    
    # Multiply
    result = gelu_gate * up
    
    # Store in-place to gate
    tl.store(gate_ptr + offsets, result.to(tl.float16), mask=mask)


# Pre-compute constants for the expected input size
_BLOCK_SIZE = 4096
_NUM_WARPS = 16
_N_ELEMENTS = 1024 * 4096
_GRID = (triton.cdiv(_N_ELEMENTS, _BLOCK_SIZE),)


class Model(nn.Module):
    def __init__(self, in_features, out_features):
        super(Model, self).__init__()
        self.fc1 = nn.Linear(in_features, out_features, bias=False)
        self.fc2 = nn.Linear(in_features, out_features, bias=False)

    def forward(self, x):
        # Use optimized GEMM from PyTorch (cuBLAS/rocBLAS)
        gate = self.fc1(x)
        up = self.fc2(x)
        
        # Fuse GELU and multiplication in-place
        gelu_mul_inplace_kernel[_GRID](gate, up, _N_ELEMENTS, _BLOCK_SIZE, num_warps=_NUM_WARPS)
        return gate


batch_size = 1024
in_features = 4096
out_features = 4096

def get_inputs():
    return [torch.rand(batch_size, in_features, dtype=torch.float16)]

def get_init_inputs():
    return [in_features, out_features]
